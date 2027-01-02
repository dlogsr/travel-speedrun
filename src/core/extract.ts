// The extraction engine: turns normalized Timeline segments (+ typed-in flights) into everything the video
// needs. A port of video/scripts/extract-history.mjs, generalized beyond one person's data: home country is
// detected, and the highlighted trips (round-the-world, most-visited country) are found automatically.
import type {LatLng, Seg} from './normalize';

export type CityRow = [name: string, lat: number, lon: number, cc: string, pop: number];
export type Airports = Record<string, [name: string, lat: number, lon: number, cc: string, city: string]>;
export type ManualFlight = {date: string; from: string; to: string; time?: string}; // date YYYY-MM-DD, time HH:MM local

export type Flight = {t: number; dur: number; from: LatLng; to: LatLng; km: number; abroad: boolean; toHome: boolean; source: 'timeline' | 'manual' | 'inferred'};
export type Track = {t: number; pts: [number, number][]; abroad: boolean};
export type City = {t: number; name: string; cc: string; ll: LatLng; pop: number; abroad: boolean; commute?: boolean};
export type TripWindow = {start: number; end: number; days: number};
export type RtwTrip = TripWindow & {title: string; subtitle: string};
export type SpotlightCandidate = {cc: string; name: string; trips: TripWindow[]};
export type Range = {from: string; to: string}; // YYYY-MM-DD, inclusive
export type TripAbroad = {title: string; start: string; end: string; days: number; countries: string[]; route: string[]; rtw: boolean};

/** One line of the flight list the user can check. id stays the same whatever the period; date is local, roughly */
export type LoggedFlight = {id: string; date: string; from: string; to: string; km: number; source: Flight['source']; removed: boolean};

export type History = {
  startDay: string;
  nDays: number;
  homeCC: string;
  homes: Record<string, LatLng>;
  totals: {km: number; flights: number; flightKm: number; countries: number; travelDays: number; tripsAbroad: number; daysAbroad: number};
  travel: number[];
  kmByDay: number[];
  countries: {name: string; cc: string; t: number}[];
  cities: City[];
  flights: Flight[];
  tracks: Track[];
  rtw: RtwTrip[];
  spotlightCandidates: SpotlightCandidate[];
  tripsAbroad: TripAbroad[]; // the ones that overlap the period
  allTrips: TripAbroad[]; // every trip in the data, whatever the period
  flightLog: LoggedFlight[]; // the period's flights, plus any the user took out
  stats: {inferred: number; corrected: number; manual: number; excluded: number};
};

const toRad = (d: number) => (d * Math.PI) / 180;
export const haversineKm = ([a1, o1]: LatLng, [a2, o2]: LatLng) => {
  const h = Math.sin(toRad(a2 - a1) / 2) ** 2 + Math.cos(toRad(a1)) * Math.cos(toRad(a2)) * Math.sin(toRad(o2 - o1) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
};
const round = (n: number) => Math.round(n * 1000) / 1000;
const lonDelta = (a: number, b: number) => ((((b - a) % 360) + 540) % 360) - 180;
const countryName = new Intl.DisplayNames(['en'], {type: 'region'});
const nameOfCountry = (cc: string) => (countryName.of(cc) ?? cc).replace(/ SAR China$/, '');

// Boroughs and airport towns that should read as the city people know
const ALIASES: Record<string, string> = {
  'New York City': 'New York',
  Queens: 'New York',
  Manhattan: 'New York',
  Brooklyn: 'New York',
  Incheon: 'Seoul',
  Tangerang: 'Jakarta',
  Narita: 'Tokyo',
  Sagamihara: 'Tokyo',
  Muntinlupa: 'Manila',
  Binan: 'Manila',
  'Quezon City': 'Manila',
};

/** Typed-in flights → flight segments (+ a stay between landing and the next takeoff, like the screenshot flights) */
export const manualToSegments = (manual: ManualFlight[], airports: Airports): Seg[] => {
  const legs = manual
    .map((m) => {
      const a = airports[m.from.trim().toUpperCase()];
      const b = airports[m.to.trim().toUpperCase()];
      if (!a || !b || !/^\d{4}-\d{2}-\d{2}$/.test(m.date)) return null;
      const from: LatLng = [a[1], a[2]];
      const to: LatLng = [b[1], b[2]];
      // No time zones in the airport data: approximate local time from longitude
      const [hh, mm] = (m.time && /^\d{1,2}:\d{2}$/.test(m.time) ? m.time : '12:00').split(':').map(Number);
      const start = Date.parse(`${m.date}T00:00:00Z`) + ((hh + mm / 60 - Math.round(a[2] / 15)) * 3600_000);
      const km = haversineKm(from, to);
      return {start, end: start + (km / 800 + 0.6) * 3600_000, from, to, fromCode: m.from, toCode: m.to, km};
    })
    .filter((x): x is NonNullable<typeof x> => !!x)
    .sort((x, y) => x.start - y.start);
  const out: Seg[] = [];
  legs.forEach((l, i) => {
    out.push({start: l.start, end: l.end, manual: true, activity: {from: l.from, to: l.to, type: 'FLYING', meters: l.km * 1000}});
    const next = legs[i + 1];
    if (next && next.fromCode.toUpperCase() === l.toCode.toUpperCase() && next.start - l.end < 60 * 864e5)
      out.push({start: l.end, end: next.start, manual: true, visit: {ll: l.to}});
  });
  return out;
};

/**
 * Home, flights and trips are always worked out from everything, then cut to the range: a trip over New Year
 * belongs to both years, and a month spent abroad doesn't change which country is home.
 * airports: names the places with no town nearby (Aspen, Kona).
 * removed: ids of flights the user says never happened; trips, countries and miles are worked out without them.
 */
export const extract = (timeline: Seg[], manual: Seg[], cityRows: CityRow[], range: Range | null = null, removed: string[] = [], airports: Airports = {}): History => {
  const segs = [...timeline, ...manual];
  if (!segs.length) throw new Error('No travel found: add a Timeline file or some flights.');

  const rangeStart = range ? Date.parse(range.from) : -Infinity;
  const rangeEnd = range ? Date.parse(range.to) + 864e5 : Infinity;
  let t0 = Infinity;
  let tEnd = -Infinity;
  for (const s of segs) {
    if (s.end <= rangeStart || s.start >= rangeEnd) continue;
    t0 = Math.min(t0, Math.max(s.start, rangeStart));
    tEnd = Math.max(tEnd, Math.min(s.end, rangeEnd));
  }
  if (t0 === Infinity) throw new Error('No travel in that date range.');
  const startDay = new Date(t0).toISOString().slice(0, 10);
  const T0 = Date.parse(startDay);
  const dayOf = (msT: number) => (msT - T0) / 864e5;
  const nDays = Math.ceil((tEnd - T0) / 864e5) + 1;
  // The range in days since startDay; anything outside it has t < lo or t >= hi
  const lo = dayOf(rangeStart);
  const hi = dayOf(rangeEnd);
  const inPeriod = (t: number) => t >= lo && t < hi;
  const yearOf = (msT: number) => new Date(msT).getUTCFullYear().toString();

  // ---- Towns: name stops and decide countries ----
  const cityGrid = new Map<string, {name: string; lat: number; lon: number; cc: string; pop: number}[]>();
  for (const [name, lat, lon, cc, pop] of cityRows) {
    const key = `${Math.floor(lat)}|${Math.floor(lon)}`;
    if (!cityGrid.has(key)) cityGrid.set(key, []);
    cityGrid.get(key)!.push({name, lat, lon, cc, pop});
  }
  const citiesNear = ([lat, lon]: LatLng, cells = 1) => {
    const near: {name: string; lat: number; lon: number; cc: string; pop: number; km: number}[] = [];
    for (let a = -cells; a <= cells; a++)
      for (let o = -cells; o <= cells; o++)
        for (const c of cityGrid.get(`${Math.floor(lat) + a}|${Math.floor(lon) + o}`) ?? []) near.push({...c, km: haversineKm([lat, lon], [c.lat, c.lon])});
    return near.sort((a, b) => a.km - b.km);
  };
  // Country = nearest real town's: within 30 km gets borders right (Nice/Monaco); remote spots look further out
  const countryCache = new Map<string, string | null>();
  const countryOf = (ll: LatLng) => {
    const key = `${ll[0].toFixed(2)},${ll[1].toFixed(2)}`;
    if (!countryCache.has(key)) {
      const near = citiesNear(ll)[0];
      const pick = near && near.km < 30 ? near : citiesNear(ll, 3)[0];
      countryCache.set(key, pick && pick.km < 250 ? pick.cc : null);
    }
    return countryCache.get(key)!;
  };
  const snapCity = (ll: LatLng) => {
    const cc = countryOf(ll);
    const near = citiesNear(ll).filter((c) => !cc || c.cc === cc);
    const metro = near.filter((c) => c.km < 80 && c.pop >= 100_000).sort((a, b) => b.pop / (b.km + 15) ** 2 - a.pop / (a.km + 15) ** 2)[0];
    const c = metro ?? near.filter((c) => c.km < 15).sort((a, b) => b.pop - a.pop)[0];
    return c && {...c, name: ALIASES[c.name] ?? c.name};
  };

  // For lists: the town, or the nearest airport's (towns under 15,000 people aren't in the data)
  const nameOf = (ll: LatLng) => {
    const town = snapCity(ll)?.name;
    if (town) return town;
    let best: {city: string; km: number} | null = null;
    for (const [, lat, lon, , city] of Object.values(airports)) {
      const km = haversineKm(ll, [lat, lon]);
      if (km < 80 && (!best || km < best.km)) best = {city, km};
    }
    return best?.city.split(/[,(]/)[0].trim() || '?';
  };

  // ---- Home: per year, the ~10 km cell with the most visit hours; home country = most hours overall ----
  const visits = segs.filter((s) => s.visit);
  const homeByYear = new Map<string, {h: number; ll: LatLng}>();
  const hoursByCountry = new Map<string, number>();
  {
    const hours = new Map<string, number>();
    for (const v of visits) {
      if (v.manual) continue;
      const [lat, lon] = v.visit!.ll;
      const key = `${yearOf(v.start)}|${lat.toFixed(1)}|${lon.toFixed(1)}`;
      hours.set(key, (hours.get(key) ?? 0) + (v.end - v.start) / 36e5);
    }
    for (const [key, h] of hours) {
      const [y, lat, lon] = key.split('|');
      const ll: LatLng = [Number(lat), Number(lon)];
      if (!homeByYear.has(y) || homeByYear.get(y)!.h < h) homeByYear.set(y, {h, ll});
    }
    for (const {h, ll} of homeByYear.values()) {
      const cc = countryOf(ll);
      if (cc) hoursByCountry.set(cc, (hoursByCountry.get(cc) ?? 0) + h);
    }
    // Years with only typed-in flights: home is where that year's first flight left from
    for (const s of manual)
      if (s.activity && !homeByYear.has(yearOf(s.start))) homeByYear.set(yearOf(s.start), {h: 0, ll: s.activity.from});
  }
  const firstManual = manual.find((s) => s.activity)?.activity?.from;
  const homeCC = [...hoursByCountry].sort((a, b) => b[1] - a[1])[0]?.[0] ?? (firstManual && countryOf(firstManual)) ?? 'US';
  const fallbackHome = homeByYear.values().next().value?.ll ?? firstManual ?? ([0, 0] as LatLng);
  const homeAt = (day: number) => homeByYear.get(yearOf(T0 + day * 864e5))?.ll ?? fallbackHome;
  const abroad = (ll: LatLng) => {
    const cc = countryOf(ll);
    return !!cc && cc !== homeCC;
  };

  // ---- Flights ----
  type F = Flight & {seg?: Seg};
  const MIN_FLIGHT_KMH = 140;
  let flights: F[] = segs
    .filter((s) => s.activity?.type === 'FLYING')
    .map((s) => {
      const {from, to} = s.activity!;
      return {seg: s, t: round(dayOf(s.start)), dur: round(dayOf(s.end) - dayOf(s.start)), from, to, km: Math.round(haversineKm(from, to)), abroad: abroad(from) || abroad(to), toHome: false, source: s.manual ? 'manual' : 'timeline'} as F;
    })
    .filter((f) => f.km > 80)
    // Google sometimes labels drives and trains as FLYING; real flights average well over this
    .filter((f) => !f.dur || f.km / (f.dur * 24) >= MIN_FLIGHT_KMH)
    .sort((a, b) => a.t - b.t);
  // Google sometimes logs the wrong landing airport, even on another continent: if you're seen
  // somewhere else within half an hour of landing, too far to have got there by ground, that's where it landed
  const fixStays = segs.filter((s) => s.visit && !s.manual).sort((a, b) => a.start - b.start);
  const pathPts = segs.flatMap((s) => s.path ?? []);
  const correctedAt: number[] = [];
  for (const f of flights) {
    if (!f.seg || f.seg.manual) continue;
    let i = 0;
    let j = fixStays.length;
    while (i < j) {
      const mid = (i + j) >> 1;
      if (fixStays[mid].start < f.seg.end - 600e3) i = mid + 1;
      else j = mid;
    }
    const after = fixStays[i];
    if (!after || after.start - f.seg.end > 1800e3 || haversineKm(after.visit!.ll, f.to) < 300) continue;
    // ...unless GPS actually put you at Google's airport (a right airport with a wrong landing time)
    if (pathPts.some((p) => p.t >= f.seg!.start && p.t <= after.start && haversineKm(p.ll, f.to!) < 100)) continue;
    correctedAt.push(f.t);
    f.to = after.visit!.ll;
    Object.assign(f, {km: Math.round(haversineKm(f.from, f.to)), abroad: abroad(f.from) || abroad(f.to)});
  }
  // Google sometimes starts a flight late or ends it early, somewhere along the way, and calls the rest a drive.
  // No drive is this fast, so:
  const TOO_FAST_KMH = 400;
  const NEARBY_DAYS = 30 / 1440;
  const groundKm = new Map<Seg, number>(); // what those "drives" really covered on the ground
  const drives = segs.filter((s) => s.activity && s.activity.type !== 'FLYING' && !s.manual).sort((a, b) => a.start - b.start);
  const tooFastDrives = drives.filter((s) => haversineKm(s.activity!.from, s.activity!.to) / ((s.end - s.start) / 36e5) > TOO_FAST_KMH);
  // Where you were in the hour or so before each takeoff (there are far too many points to search them all every time)
  const hourOf = (ms: number) => Math.floor(ms / 36e5);
  const takeoffHours = new Set(flights.flatMap((f) => (f.seg ? [hourOf(f.seg.start), hourOf(f.seg.start) - 1] : [])));
  const seenAt: {t: number; ll: LatLng}[] = [];
  const saw = (t: number, ll: LatLng) => takeoffHours.has(hourOf(t)) && seenAt.push({t, ll});
  for (const p of pathPts) saw(p.t, p.ll);
  for (const s of fixStays) saw(s.start, s.visit!.ll), saw(s.end, s.visit!.ll);
  for (const s of drives) saw(s.start, s.activity!.from);
  seenAt.sort((a, b) => a.t - b.t);
  const inFlight = (ms: number) => flights.some((f) => dayOf(ms) > f.t && dayOf(ms) < f.t + f.dur);
  for (const f of flights) {
    if (!f.seg || f.seg.manual) continue;
    const before = {from: f.from, to: f.to};
    // Takeoff: seen somewhere else just before, too far away to have driven → it left from there.
    // (If that's where it landed, you never went anywhere: a GPS glitch, dropped below for being too short.)
    const start = f.seg.start;
    const real = seenAt.filter((p) => p.t < start && p.t >= start - NEARBY_DAYS * 864e5 && !inFlight(p.t)).reverse().find((p) => {
      const km = haversineKm(p.ll, f.from);
      return km > 150 && km / ((start - p.t) / 36e5) > TOO_FAST_KMH;
    });
    if (real) {
      for (const d of drives) if (Math.abs(d.end - start) < NEARBY_DAYS * 864e5 && haversineKm(d.activity!.to, f.from) < 5) groundKm.set(d, haversineKm(d.activity!.from, real.ll));
      f.from = real.ll;
    }
    // Landing: an impossibly fast "drive" straight on from there is the rest of the flight
    for (const d of tooFastDrives) {
      const gap = dayOf(d.start) - (f.t + f.dur);
      if (gap < -0.001 || gap > NEARBY_DAYS || haversineKm(d.activity!.from, f.to) > 5) continue;
      f.to = d.activity!.to;
      f.dur = round(dayOf(d.end) - f.t);
      groundKm.set(d, 0);
    }
    if (f.from === before.from && f.to === before.to) continue;
    correctedAt.push(f.t);
    Object.assign(f, {km: Math.round(haversineKm(f.from, f.to)), abroad: abroad(f.from) || abroad(f.to)});
  }
  flights = flights.filter((f) => f.km > 80);
  const flightSegs = new Set(flights.map((f) => f.seg));
  const excluded = segs.filter((s) => s.activity?.type === 'FLYING' && !flightSegs.has(s) && inPeriod(dayOf(s.start))).length;
  const sameFlight = (a: Flight, b: Flight) => Math.abs(a.t - b.t) < 1 && haversineKm(a.from, b.from) < 150 && haversineKm(a.to, b.to) < 150;
  // Typed-in flights that Google also recorded: keep Google's (it has real times)
  flights = flights.filter((f) => f.source !== 'manual' || !flights.some((g) => g.source === 'timeline' && sameFlight(f, g)));

  // ---- Inferred flights: a >500 km jump between GPS fixes that only a plane explains ----
  const fixes: {t: number; ll: LatLng}[] = [];
  for (const s of timeline) {
    if (s.visit) fixes.push({t: dayOf(s.start), ll: s.visit.ll}, {t: dayOf(s.end), ll: s.visit.ll});
    for (const p of s.path ?? []) fixes.push({t: dayOf(p.t), ll: p.ll});
    if (s.activity && s.activity.type !== 'FLYING') fixes.push({t: dayOf(s.start), ll: s.activity.from}, {t: dayOf(s.end), ll: s.activity.to});
  }
  for (const f of flights) if (f.source === 'timeline') fixes.push({t: f.t, ll: f.from}, {t: f.t + f.dur, ll: f.to});
  fixes.sort((a, b) => a.t - b.t);
  const inferred: F[] = [];
  for (let i = 1; i < fixes.length; i++) {
    const [a, b] = [fixes[i - 1], fixes[i]];
    const km = haversineKm(a.ll, b.ll);
    if (km < 500) continue;
    if ((b.t - a.t) * 24 < km / 950) continue; // faster than a jet: GPS glitch
    const next = fixes[i + 1];
    if (next && haversineKm(b.ll, next.ll) > 500 && haversineKm(a.ll, next.ll) < 500) continue; // lone point that snaps back
    if (flights.some((f) => f.t < b.t && f.t + f.dur > a.t)) continue;
    const gapDays = b.t - a.t;
    if (km / (gapDays * 24) < 150 && !(km >= 2500 && gapDays <= 5)) continue; // could have driven
    const hours = km / 800 + 1;
    inferred.push({t: round(Math.max(a.t, b.t - hours / 24)), dur: round(Math.min(hours / 24, gapDays)), from: a.ll, to: b.ll, km: Math.round(km), abroad: abroad(a.ll) || abroad(b.ll), toHome: false, source: 'inferred'});
  }
  // ---- Flights Google called a drive (or nothing): at one airport, then at another sooner than any car or train ----
  const AIRPORT_KM = 4;
  const HOP_KM = 300;
  const HOP_KMH = 250;
  const airportGrid = new Map<string, {code: string; ll: LatLng}[]>();
  for (const [code, [, lat, lon]] of Object.entries(airports)) {
    const key = `${Math.round(lat)}|${Math.round(lon)}`;
    if (!airportGrid.has(key)) airportGrid.set(key, []);
    airportGrid.get(key)!.push({code, ll: [lat, lon]});
  }
  const airportAt = ([lat, lon]: LatLng) => {
    for (const a of [Math.floor(lat), Math.ceil(lat)])
      for (const o of [Math.floor(lon), Math.ceil(lon)])
        for (const x of airportGrid.get(`${a}|${o}`) ?? []) if (haversineKm(x.ll, [lat, lon]) < AIRPORT_KM) return x;
    return null;
  };
  let lastAirport: {t: number; code: string; ll: LatLng} | null = null;
  for (const fix of fixes) {
    const here = airportAt(fix.ll);
    if (!here) continue;
    const a = lastAirport;
    lastAirport = {t: fix.t, ...here};
    if (!a || a.code === here.code) continue;
    const km = haversineKm(a.ll, here.ll);
    const hours = (fix.t - a.t) * 24;
    if (km < HOP_KM || km / hours < HOP_KMH || km / hours > 950) continue;
    if ([...flights, ...inferred].some((f) => f.t < fix.t && f.t + f.dur > a.t)) continue;
    inferred.push({t: round(a.t), dur: round(fix.t - a.t), from: a.ll, to: here.ll, km: Math.round(km), abroad: abroad(a.ll) || abroad(here.ll), toHome: false, source: 'inferred'});
  }
  // Seen at the destination too recently to have flown out and back since: the phone was wrong about being away
  const firstFixAfter = (t: number) => {
    let i = 0;
    let j = fixes.length;
    while (i < j) {
      const mid = (i + j) >> 1;
      if (fixes[mid].t < t) i = mid + 1;
      else j = mid;
    }
    return i;
  };
  const neverLeft = (f: Flight) => {
    const outAndBackDays = (2 * (f.km / 800 + 1.5)) / 24;
    for (let i = firstFixAfter(f.t + f.dur - outAndBackDays); i < fixes.length && fixes[i].t < f.t; i++) if (haversineKm(fixes[i].ll, f.to) < 100) return true;
    return false;
  };
  const keptInferred = inferred.filter((x) => !flights.some((f) => sameFlight(f, x)));
  flights.push(...keptInferred);
  flights.sort((a, b) => a.t - b.t);

  // ---- Clean-up: out-and-back GPS glitches, and one flight split in two mid-air ----
  for (let i = 1; i < flights.length; i++) {
    const [a, b] = [flights[i - 1], flights[i]];
    const gap = b.t - (a.t + a.dur);
    if (haversineKm(a.to, b.from) > 100 || gap > 1 / 24 || a.source === 'manual' || b.source === 'manual') continue;
    const direct = haversineKm(a.from, b.to);
    if (direct < 100) {
      flights.splice(i - 1, 2);
      i--;
    } else if (gap >= 0 && gap < 30 / 1440 && a.km + b.km < direct * 1.02) {
      flights.splice(i - 1, 2, {...a, to: b.to, dur: round(b.t + b.dur - a.t), km: Math.round(direct), abroad: a.abroad || b.abroad});
      i--;
    }
  }
  // A flight to where you already were within the hour, too far from its takeoff to have gone there and back: a GPS glitch
  flights = flights.filter((f) => {
    if (f.source === 'inferred') return !neverLeft(f);
    if (!f.seg || f.seg.manual) return true;
    const start = f.seg.start;
    return !seenAt.some((p) => p.t < start && p.t >= start - 3600e3 && haversineKm(p.ll, f.to) < 50 && haversineKm(p.ll, f.from) / ((start - p.t) / 36e5) > TOO_FAST_KMH);
  });
  // A guessed flight starts from where the last one landed, if there was no time to get anywhere else
  for (let i = 1; i < flights.length; i++) {
    const [a, b] = [flights[i - 1], flights[i]];
    const km = haversineKm(a.to, b.from);
    const hours = (b.t - a.t - a.dur) * 24;
    if (b.source !== 'inferred' || a.source === 'manual' || km < 150 || hours <= 0 || km / hours < TOO_FAST_KMH || haversineKm(a.to, b.to) < 150) continue;
    Object.assign(b, {from: a.to, km: Math.round(haversineKm(a.to, b.to)), abroad: abroad(a.to) || abroad(b.to)});
  }
  for (const f of flights) {
    f.toHome = countryOf(f.to) === homeCC;
    delete f.seg;
  }
  // ---- Flights the user took out: still listed, so they can be put back, but gone from everything below ----
  const place = (ll: LatLng) => ll.map((x) => x.toFixed(1)).join(',');
  const idOf = (f: Flight) => `${new Date(T0 + f.t * 864e5).toISOString().slice(0, 16)}|${place(f.from)}|${place(f.to)}`;
  const out = new Set(removed);
  const logged = flights.filter((f) => inPeriod(f.t));
  flights = flights.filter((f) => !out.has(idOf(f)));
  const periodFlights = flights.filter((f) => inPeriod(f.t));

  // ---- Ground tracks ----
  const tracks: Track[] = [];
  for (const s of timeline) {
    if (!s.path?.length) continue;
    let cur: Track | null = null;
    let last: LatLng | null = null;
    for (const p of s.path) {
      if (last && haversineKm(last, p.ll) > 150) cur = null;
      if (!cur) {
        cur = {t: round(dayOf(p.t)), pts: [], abroad: false};
        tracks.push(cur);
      } else if (last && haversineKm(last, p.ll) < 1.2) continue;
      cur.pts.push([round(p.ll[1]), round(p.ll[0])]);
      last = p.ll;
    }
  }
  const groundTracks = tracks
    .filter((t) => t.pts.length > 1 && inPeriod(t.t))
    .map((t) => {
      const [lon, lat] = t.pts[Math.floor(t.pts.length / 2)];
      return {...t, abroad: abroad([lat, lon])};
    })
    .sort((a, b) => a.t - b.t);

  // ---- Distance per day: ground travel + each flight's great-circle km ----
  // Google also logs some flights a second time as ground travel, and GPS glitches as drives across a continent
  const MAX_ROAD_KMH = 160;
  const MAX_RAIL_KMH = 320;
  const groundKmOf = (s: Seg) => {
    const {from, to, type, meters} = s.activity!;
    const [start, end] = [dayOf(s.start), dayOf(s.end)];
    const hours = Math.max((s.end - s.start) / 36e5, 1 / 60);
    const max = (type.includes('TRAIN') ? MAX_RAIL_KMH : MAX_ROAD_KMH) * hours;
    const km = meters! / 1000;
    const direct = haversineKm(from, to);
    if (Math.max(km, direct) > 100 && flights.some((f) => Math.min(end, f.t + f.dur) - Math.max(start, f.t) > 0.3 * Math.min(end - start, f.dur))) return 0;
    return km <= max ? km : direct <= max ? direct : 0;
  };
  const kmByDay = new Array(nDays).fill(0);
  for (const f of periodFlights) kmByDay[Math.floor(f.t)] += f.km;
  for (const s of segs) {
    if (!s.activity?.meters || s.activity.type === 'FLYING' || !inPeriod(dayOf(s.start))) continue;
    const d = Math.floor(dayOf(s.start));
    if (d >= 0 && d < nDays) kmByDay[d] += groundKm.get(s) ?? groundKmOf(s);
  }

  // ---- Countries: first real stop (30+ min on the ground, not mid-flight, or a landing) ----
  const inAir = (t: number) => flights.some((f) => t > f.t + 0.01 && t < f.t + f.dur - 0.01);
  // Stays of at least this long that overlap the period; one already under way when it starts counts from its first day
  const staysOf = (hours: number) =>
    visits
      .filter((v) => (v.end - v.start) / 36e5 >= hours && dayOf(v.end) > lo && dayOf(v.start) < hi && !inAir(dayOf(v.start)))
      .map((v) => ({t: Math.max(dayOf(v.start), lo), ll: v.visit!.ll}));
  // Landings in the period, or from a flight that took off in it
  const landings = flights.filter((f) => inPeriod(f.t) || inPeriod(f.t + f.dur)).map((f) => ({t: f.t + f.dur, ll: f.to}));
  const groundStops = [...staysOf(0.5), ...landings].sort((a, b) => a.t - b.t);
  const firstSeen = new Map<string, number>();
  for (const {t, ll} of groundStops) {
    const cc = countryOf(ll);
    if (cc && !firstSeen.has(cc)) firstSeen.set(cc, round(t));
  }
  const countries = [...firstSeen].map(([cc, t]) => ({name: nameOfCountry(cc), cc, t}));

  // ---- Travel days (pace the video: these play slower) ----
  const travel = new Array(nDays).fill(0);
  for (const f of periodFlights) travel[Math.min(nDays - 1, Math.max(0, Math.floor(f.t)))] = 1;
  for (const v of visits) {
    const d = Math.floor(dayOf(v.start));
    if (d >= 0 && d < nDays && haversineKm(homeAt(d), v.visit!.ll) > 150) travel[d] = 1;
  }

  // ---- City stops ----
  const stays = staysOf(2);
  const arrivals = [
    ...stays,
    ...landings.filter((a) => !stays.some((v) => v.t >= a.t - 0.05 && v.t - a.t < 0.5 && haversineKm(v.ll, a.ll) < 100)),
  ].sort((a, b) => a.t - b.t);
  const lastShown = new Map<string, number>();
  const cities: City[] = [];
  for (const {t, ll} of arrivals) {
    const home = homeAt(t);
    if (haversineKm(home, ll) < 150) continue;
    const c = snapCity(ll);
    if (!c) continue;
    const atHome = c.cc === homeCC;
    // In the home country: only big cities, only if you flew in, and the commute (≤700 km) once a year
    if (atHome && c.pop < 800_000) continue;
    if (atHome && !flights.some((f) => f.t + f.dur <= t + 0.05 && t - (f.t + f.dur) < 3 && haversineKm(f.to, [c.lat, c.lon]) < 100)) continue;
    const key = `${c.name}|${c.cc}`;
    const commute = atHome && haversineKm(home, [c.lat, c.lon]) < 700;
    const gap = commute ? 365 : 30;
    if (t - (lastShown.get(key) ?? -Infinity) > gap)
      cities.push({t: round(t), name: c.name, cc: c.cc, ll: [round(c.lat), round(c.lon)], pop: c.pop, abroad: !atHome, ...(commute ? {commute} : {})});
    lastShown.set(key, t);
  }

  // ---- Trips abroad: leave home country by plane → land back ----
  type Trip = {start: number; end: number; legs: Flight[]};
  const trips: Trip[] = [];
  {
    let cur: Trip | null = null;
    for (const f of flights) {
      const [from, to] = [countryOf(f.from), countryOf(f.to)];
      if (!cur && from === homeCC && to && to !== homeCC) cur = {start: f.t, end: f.t + f.dur, legs: [f]};
      else if (cur) {
        cur.legs.push(f);
        cur.end = f.t + f.dur;
        if (to === homeCC) {
          trips.push(cur);
          cur = null;
        }
      }
    }
  }
  const periodTrips = trips.filter((tr) => tr.end > lo && tr.start < hi);
  const abroadDays = new Set<number>();
  for (const tr of periodTrips) for (let d = Math.floor(tr.start); d <= Math.floor(tr.end); d++) if (inPeriod(d)) abroadDays.add(d);

  // Round the world: the route keeps going one way until it has covered nearly all longitudes
  const rtwCandidates = trips.filter((tr) => {
    let acc = 0;
    let prev = tr.legs[0].from;
    for (const f of tr.legs) {
      acc += lonDelta(prev[1], f.from[1]) + lonDelta(f.from[1], f.to[1]);
      prev = f.to;
    }
    return Math.abs(acc) >= 300;
  });
  const short = (cc: string) => (cc === 'US' ? 'USA' : cc === 'GB' ? 'UK' : nameOfCountry(cc));
  const titles = ['Around the world', 'Around the world, again', 'Around the world, a third time'];
  // Only highlighted when the whole loop is in the period: half of one isn't a trip around the world
  const rtw: RtwTrip[] = rtwCandidates.filter((tr) => tr.start >= lo && tr.end < hi).map((tr, i) => {
    const seq: string[] = [];
    for (const ll of [tr.legs[0].from, ...tr.legs.map((f) => f.to)]) {
      const cc = countryOf(ll);
      const name = cc ? short(cc) : null;
      if (name && seq[seq.length - 1] !== name) seq.push(name);
    }
    const subtitle = seq.length > 6 ? [...seq.slice(0, 5), seq[seq.length - 1]].join(' → ') : seq.join(' → ');
    return {start: round(tr.start - 0.5), end: round(tr.end + 0.5), days: Math.max(1, Math.round(tr.end - tr.start)), title: titles[Math.min(i, 2)], subtitle};
  });

  // Spotlight candidates: countries with the most separate trips (12+ h on the ground)
  const tripsByCountry = new Map<string, TripWindow[]>();
  {
    const byCC = new Map<string, {start: number; end: number; hours: number}[]>();
    for (const v of [...visits].sort((a, b) => a.start - b.start)) {
      const cc = countryOf(v.visit!.ll);
      if (!cc || cc === homeCC) continue;
      const [a, b] = [dayOf(v.start), dayOf(v.end)];
      const list = byCC.get(cc) ?? [];
      const last = list[list.length - 1];
      if (last && a - last.end < 4) {
        last.end = Math.max(last.end, b);
        last.hours += (b - a) * 24;
      } else list.push({start: a, end: b, hours: (b - a) * 24});
      byCC.set(cc, list);
    }
    for (const [cc, list] of byCC) {
      const real = list.filter((x) => x.hours >= 12 && x.end > lo && x.start < hi).map((x) => ({start: round(x.start - 0.75), end: round(x.end + 0.75), days: Math.max(1, Math.round(x.end - x.start))}));
      if (real.length >= 2) tripsByCountry.set(cc, real);
    }
  }
  const spotlightCandidates = [...tripsByCountry]
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 6)
    .map(([cc, list]) => ({cc, name: nameOfCountry(cc), trips: list}));

  const iso = (t: number) => new Date(T0 + t * 864e5).toISOString().slice(0, 10);
  const describe = (tr: Trip): TripAbroad => {
    const cc = new Set(tr.legs.flatMap((f) => [countryOf(f.from), countryOf(f.to)]).filter((c): c is string => !!c && c !== homeCC));
    const names = [...cc].map(short);
    return {
      // "Japan", "UK, India & Japan", or "Italy, France + 4 more"
      title: names.length > 3 ? `${names.slice(0, 2).join(', ')} + ${names.length - 2} more` : names.join(', ').replace(/, ([^,]*)$/, ' & $1'),
      start: iso(tr.start),
      end: iso(tr.end),
      days: Math.floor(tr.end) - Math.floor(tr.start) + 1,
      countries: [...cc].map(nameOfCountry),
      route: [tr.legs[0].from, ...tr.legs.map((f) => f.to)].map(nameOf),
      rtw: rtwCandidates.includes(tr),
    };
  };
  return {
    startDay,
    nDays,
    homeCC,
    homes: Object.fromEntries([...homeByYear].map(([y, {ll}]) => [y, ll])),
    totals: {
      km: kmByDay.reduce((a, b) => a + Math.round(b), 0),
      flights: periodFlights.length,
      flightKm: periodFlights.reduce((a, f) => a + f.km, 0),
      countries: countries.length,
      travelDays: travel.reduce((a, b) => a + b, 0),
      tripsAbroad: periodTrips.length,
      daysAbroad: abroadDays.size,
    },
    travel,
    kmByDay: kmByDay.map(Math.round),
    countries,
    cities,
    flights: periodFlights,
    tracks: groundTracks,
    rtw,
    spotlightCandidates,
    tripsAbroad: periodTrips.map(describe),
    allTrips: trips.map(describe),
    flightLog: logged.map((f) => ({
      id: idOf(f),
      date: iso(f.t + Math.round(f.from[1] / 15) / 24),
      from: nameOf(f.from),
      to: nameOf(f.to),
      km: f.km,
      source: f.source,
      removed: out.has(idOf(f)),
    })),
    stats: {
      inferred: periodFlights.filter((f) => f.source === 'inferred').length,
      corrected: correctedAt.filter(inPeriod).length,
      manual: periodFlights.filter((f) => f.source === 'manual').length,
      excluded,
    },
  };
};
