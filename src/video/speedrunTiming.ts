// Timing and camera for the speed run, built from one person's extracted history and their chosen highlights.
// A trimmed copy of video/src/speedrunTiming.ts (the "trend" cut): fixed-size tilted globe that follows where
// recent travel is, holds on trips abroad, and rides along (zoomed in) on round-the-world trips.
import {geoInterpolate} from 'd3-geo';
import {createContext, useContext} from 'react';
import type {History, RtwTrip, TripWindow} from '../core/extract';
import {Camera, lerpCamera, lonDelta} from './camera';
import {mergeTrails} from './detail';

export const SR = {
  fps: 30,
  sweepStart: 24, // tracks start drawing under the intro title
  outroFrames: 100, // after the run: the whole map lights up
};

export type LonLat = [number, number];
export type Flight = {f: number; fly: number; from: LonLat; to: LonLat; km: number; abroad: boolean; toHome: boolean; win: number};
export type Track = {f: number; pts: LonLat[]; abroad: boolean; win: number};

export const GOLD = '#ffd166';
export const SPOT_COLOR = '#ff5d73';

/** The dates the video covers (inclusive, YYYY-MM-DD) */
export type Period = {from: string; to: string};

const MONTH_ABBR = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
/** "2026", "MAR – AUG 2026", "NOV 2025 – FEB 2026", or "2011 – 2026" */
export const periodLabel = ({from, to}: Period) => {
  const [y1, m1, d1] = from.split('-').map(Number);
  const [y2, m2, d2] = to.split('-').map(Number);
  const wholeYears = m1 === 1 && d1 <= 15 && m2 === 12 && d2 >= 15;
  if (y1 === y2) return wholeYears ? `${y1}` : m1 === m2 ? `${MONTH_ABBR[m1 - 1]} ${y1}` : `${MONTH_ABBR[m1 - 1]} – ${MONTH_ABBR[m2 - 1]} ${y1}`;
  if (wholeYears || y2 - y1 >= 3) return `${y1} – ${y2}`;
  return `${MONTH_ABBR[m1 - 1]} ${y1} – ${MONTH_ABBR[m2 - 1]} ${y2}`;
};

export type Highlights = {
  rtw: RtwTrip[]; // round-the-world trips to ride along on
  spotlight: {name: string; trips: TripWindow[]} | null; // e.g. every trip to Japan, in red
  trip: {title: string; subtitle: string; days: number} | null; // the whole video is this one trip, ridden along with
};

// Pacing (frames): highlighted trips get fixed slow-motion windows; each city stop outside them gets a little time
const SPOT_FRAMES = 16;
const CITY_FRAMES = 2.5;
const ABROAD_CITY_FRAMES = 5;
const BASE_FRAMES = 180; // everything else (the years at home)
const MIN_SWEEP = 600; // ~25s run minimum
const MAX_SWEEP = 1400; // ~55s with the ending
// Single-trip videos: frames for each flight, each city stop, and all the time in between
const legFrames = (km: number) => Math.min(Math.max(20 + km / 200, 24), 75);
const TRIP_CITY_FRAMES = 24;
const TRIP_BASE_FRAMES = 40;
const MIN_TRIP_SWEEP = 240;
const MAX_TRIP_SWEEP = 900;
const rtwFrames = (days: number) => Math.min(Math.max(60 + days * 8, 120), 240);

const build = (history: History, hl: Highlights, period: Period) => {
  const START_MS = Date.parse(history.startDay);
  const ll = ([lat, lon]: number[]): LonLat => [lon, lat];
  const {trip} = hl;

  // ---- Highlighted windows ----
  const rtwWindows = hl.rtw.map((x) => ({
    startDay: x.start,
    endDay: x.end,
    frames: rtwFrames(x.days),
    title: x.title,
    subtitle: x.subtitle,
    color: GOLD,
    key: 'rtw',
  }));
  const insideRtw = (day: number) => rtwWindows.some((w) => day >= w.startDay && day < w.endDay);
  const spotTrips = hl.spotlight?.trips ?? [];
  const spotWindows = spotTrips
    .map((x, i) => ({x, n: i + 1}))
    .filter(({x}) => !insideRtw((x.start + x.end) / 2)) // already slowed down as part of a bigger trip
    .map(({x, n}) => ({
      startDay: x.start,
      endDay: x.end,
      frames: SPOT_FRAMES,
      title: hl.spotlight!.name,
      subtitle: `Trip ${n} of ${spotTrips.length} · ${x.days} ${x.days === 1 ? 'day' : 'days'}`,
      color: SPOT_COLOR,
      key: 'spot',
    }));
  const tripFrames =
    TRIP_BASE_FRAMES + history.flights.reduce((a, x) => a + legFrames(x.km), 0) + history.cities.length * TRIP_CITY_FRAMES;
  const tripSweep = Math.round(Math.min(Math.max(tripFrames, MIN_TRIP_SWEEP), MAX_TRIP_SWEEP));
  const WINDOWS = trip
    ? [{startDay: 0, endDay: history.nDays, frames: tripSweep, title: trip.title, subtitle: trip.subtitle, color: GOLD, key: 'rtw'}]
    : [...rtwWindows, ...spotWindows];
  const windowAt = (day: number) => WINDOWS.findIndex((w) => day >= w.startDay && day < w.endDay);
  const windowFrames = WINDOWS.reduce((a, x) => a + x.frames, 0);

  // ---- How long the run is: sized to how much travel there is ----
  const outsideCities = history.cities.filter((c) => windowAt(c.t) < 0);
  const cityFrames = outsideCities.reduce((a, c) => a + (c.abroad ? ABROAD_CITY_FRAMES : CITY_FRAMES), 0);
  const sweepEnd = trip ? SR.sweepStart + tripSweep : Math.round(Math.min(Math.max(SR.sweepStart + windowFrames + cityFrames + BASE_FRAMES, MIN_SWEEP), MAX_SWEEP));
  const sweepLen = sweepEnd - SR.sweepStart;
  const duration = sweepEnd + SR.outroFrames;

  // ---- Time warp, hourly: travel days play slower than days at home ----
  const TRAVEL_SLOWDOWN = 6;
  const BLUR_DAYS = 3;
  const IN_FLIGHT_SLOWDOWN = 20; // inside highlighted trips, so the camera can ride along with each plane
  const nHours = history.nDays * 24;
  const weights = Array.from({length: nHours}, (_, h) => {
    const d = Math.floor(h / 24);
    let near = 0;
    for (let k = -BLUR_DAYS; k <= BLUR_DAYS; k++) near = Math.max(near, history.travel[d + k] ?? 0);
    return 1 + (TRAVEL_SLOWDOWN - 1) * near;
  });
  const winOfHour = Array.from({length: nHours}, (_, h) => windowAt(h / 24));
  // Each city stop outside the highlights gets a few frames of its own (over the day after it)
  {
    const restFrames = sweepLen - windowFrames;
    const bumps = outsideCities.map((c) => ({h0: Math.floor(c.t * 24), h1: Math.floor(c.t * 24) + 24, frames: c.abroad ? ABROAD_CITY_FRAMES : CITY_FRAMES}));
    if (bumps.length && restFrames > 0) {
      const base = weights.reduce((a, w, h) => a + (winOfHour[h] < 0 ? w : 0), 0);
      const wanted = bumps.reduce((a, b) => a + b.frames, 0);
      const squeeze = Math.min(1, (0.85 * restFrames) / wanted); // never claim so much the warp runs backwards
      const perFrame = base / (restFrames - wanted * squeeze);
      for (const b of bumps) {
        const perHour = (b.frames * squeeze * perFrame) / (b.h1 - b.h0);
        for (let h = b.h0; h < Math.min(b.h1, nHours); h++) if (winOfHour[h] < 0) weights[h] += perHour;
      }
    }
  }
  for (let h = 0; h < nHours; h++) if (winOfHour[h] >= 0) weights[h] = 1;
  for (const x of history.flights)
    for (let h = Math.floor(x.t * 24); h < Math.ceil((x.t + x.dur) * 24); h++) if (winOfHour[h] >= 0) weights[h] = IN_FLIGHT_SLOWDOWN;
  // Rescale so each highlighted window gets exactly its frame budget
  if (WINDOWS.length && !trip) {
    const restWeight = weights.reduce((a, w, h) => a + (winOfHour[h] < 0 ? w : 0), 0);
    const perFrame = restWeight / Math.max(1, sweepLen - windowFrames);
    const sums = WINDOWS.map(() => 0);
    weights.forEach((w, h) => winOfHour[h] >= 0 && (sums[winOfHour[h]] += w));
    for (let h = 0; h < nHours; h++) {
      const i = winOfHour[h];
      if (i >= 0 && sums[i] > 0) weights[h] *= (WINDOWS[i].frames * perFrame) / sums[i];
    }
  }
  // One trip: each flight and city stop gets its own frames, so a long stay doesn't crowd out the travel
  if (trip) {
    weights.fill(TRIP_BASE_FRAMES / nHours);
    const spend = (from: number, to: number, frames: number) => {
      const h0 = Math.min(Math.max(Math.floor(from), 0), nHours - 1);
      const h1 = Math.min(Math.max(Math.ceil(to), h0 + 1), nHours);
      for (let h = h0; h < h1; h++) weights[h] += frames / (h1 - h0);
    };
    for (const x of history.flights) spend(x.t * 24, (x.t + x.dur) * 24, legFrames(x.km));
    for (const c of history.cities) spend(c.t * 24, c.t * 24 + 24, TRIP_CITY_FRAMES);
  }
  const cum = [0];
  for (const w of weights) cum.push(cum[cum.length - 1] + w);
  const totalWeight = cum[cum.length - 1];

  /** Fractional day (since history.startDay) → frame */
  const frameOfDay = (day: number) => {
    const hr = Math.min(Math.max(day * 24, 0), nHours - 1e-6);
    const i = Math.floor(hr);
    return SR.sweepStart + ((cum[i] + (hr - i) * weights[i]) / totalWeight) * sweepLen;
  };
  /** Frame → fractional day */
  const dayAtFrame = (frame: number) => {
    const w = ((frame - SR.sweepStart) / sweepLen) * totalWeight;
    if (w <= 0) return 0;
    if (w >= totalWeight) return history.nDays;
    let lo = 0;
    let hi = weights.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cum[mid] <= w) lo = mid;
      else hi = mid - 1;
    }
    return (lo + (w - cum[lo]) / weights[lo]) / 24;
  };
  const dateAtFrame = (frame: number) => new Date(START_MS + dayAtFrame(frame) * 864e5);
  const WINDOW_FRAMES = WINDOWS.map((w) => ({...w, from: frameOfDay(w.startDay), to: frameOfDay(w.endDay)}));

  const FLIGHTS: Flight[] = history.flights.map((x) => {
    const f = frameOfDay(x.t);
    return {f, fly: Math.max(frameOfDay(x.t + x.dur) - f, 10), from: ll(x.from), to: ll(x.to), km: x.km, abroad: x.abroad, toHome: x.toHome, win: windowAt(x.t)};
  });
  const TRACKS: Track[] = history.tracks.map((x) => ({f: frameOfDay(x.t), pts: x.pts as LonLat[], abroad: x.abroad, win: windowAt(x.t)}));
  // The same tracks once they've settled into the map, with repeats of the same road merged
  const TRAILS = mergeTrails(TRACKS, (t) => (t.win >= 0 ? WINDOWS[t.win].key : t.abroad ? 'abroad' : 'home'));
  // On a single trip only the countries you went to count, not home
  const COUNTRIES = history.countries.filter((c) => !trip || c.cc !== history.homeCC).map((c) => ({name: c.name, f: frameOfDay(c.t)}));
  // n = how many times this city has come up so far (1 on the first visit)
  const CITIES = (() => {
    const seen = new Map<string, number>();
    return history.cities.map((c) => {
      const n = (seen.get(c.name) ?? 0) + 1;
      seen.set(c.name, n);
      return {...c, n, ll: ll(c.ll), f: frameOfDay(c.t)};
    });
  })();
  // Miles so far = ground miles up to today + each flight's miles as its plane flies
  const kmUpToFrame = (() => {
    const flightKmByDay = new Array(history.nDays).fill(0);
    for (const x of history.flights) flightKmByDay[Math.min(history.nDays - 1, Math.max(0, Math.floor(x.t)))] += x.km;
    const groundByDay = history.kmByDay.map((k, d) => Math.max(0, k - flightKmByDay[d]));
    const cumGround = [0];
    for (const k of groundByDay) cumGround.push(cumGround[cumGround.length - 1] + k);
    return (frame: number) => {
      const d = dayAtFrame(frame);
      const i = Math.min(Math.floor(d), history.nDays - 1);
      const ground = cumGround[i] + (d - i) * (groundByDay[i] ?? 0);
      return ground + FLIGHTS.reduce((a, x) => (x.f > frame ? a : a + x.km * Math.min(1, (frame - x.f) / x.fly)), 0);
    };
  })();

  // ---- Camera ----
  const toVec = ([lon, lat]: LonLat) => {
    const l = (lon * Math.PI) / 180;
    const p = (lat * Math.PI) / 180;
    return [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)];
  };
  const toLonLat = ([x, y, z]: number[]): LonLat => [(Math.atan2(y, x) * 180) / Math.PI, (Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI];
  const homes = history.homes as Record<string, number[]>;
  const firstHome = Object.values(homes)[0] ?? [0, 0];
  const homeVec = (day: number) => toVec(ll(homes[new Date(START_MS + day * 864e5).getUTCFullYear()] ?? firstHome));

  const SPIN_DEG = -0.6; // per frame when nothing's happening abroad
  const TILT = -16; // roll, so the axis leans like a desk globe
  const BASE_LAT = 20;
  const TREND_SIGMA = 12;
  const TREND_LEAD = 10; // frames the camera looks ahead
  const TRIP_HOLD = 25; // frames the camera stays with a trip's cities abroad
  const TREND_R = 440;
  const RIDE_R = 1100; // zoomed right in while riding along on round-the-world trips

  const cameras: Camera[] = (() => {
    // Points far from home count far more, so hops near home don't drown out a trip abroad
    const farWeight = (v: number[], f: number) => {
      const h = homeVec(dayAtFrame(f));
      return 0.05 + Math.min(Math.acos(Math.min(1, v[0] * h[0] + v[1] * h[1] + v[2] * h[2])) * 4, 3);
    };
    const samples: {f: number; v: number[]; w: number}[] = [];
    for (const x of FLIGHTS) {
      const n = Math.max(2, Math.ceil(x.km / 600));
      const interp = geoInterpolate(x.from, x.to);
      for (let i = 0; i < n; i++) {
        const f = x.f + (x.fly * i) / (n - 1);
        const v = toVec(interp(i / (n - 1)));
        samples.push({f, v, w: farWeight(v, f)});
      }
    }
    for (const c of CITIES) if (c.abroad) samples.push({f: c.f, v: toVec(c.ll), w: 6 * farWeight(toVec(c.ll), c.f)});
    for (const t of TRACKS) if (t.abroad) samples.push({f: t.f, v: toVec(t.pts[Math.floor(t.pts.length / 2)]), w: 0.5 * farWeight(toVec(t.pts[Math.floor(t.pts.length / 2)]), t.f)});
    samples.sort((a, b) => a.f - b.f);

    const start = toLonLat(homeVec(0));
    const keys: {lon: number; lat: number; r: number; cy: number}[] = [];
    let lon = start[0];
    let lat = BASE_LAT;
    let lo = 0;
    for (let f = 0; f < duration; f++) {
      const fa = f + TREND_LEAD;
      while (lo < samples.length && samples[lo].f < fa - 3 * TREND_SIGMA) lo++;
      const sum = [0, 0, 0];
      let wsum = 0;
      for (let i = lo; i < samples.length && samples[i].f < fa + TREND_SIGMA; i++) {
        const e = samples[i];
        const w = e.w * Math.exp(-(((fa - e.f) / TREND_SIGMA) ** 2) / 2);
        sum[0] += e.v[0] * w;
        sum[1] += e.v[1] * w;
        sum[2] += e.v[2] * w;
        wsum += w;
      }
      const len = Math.hypot(...sum);
      let conf = wsum > 0 ? Math.min(1, wsum / 4) * (len / wsum) : 0;
      let [tLon, tLat] = len > 0 ? toLonLat(sum) : [lon, BASE_LAT];
      // While abroad, hold on the trip's own cities so a short trip isn't swept away by the next one
      const tripCities = CITIES.filter((c) => c.abroad && c.f <= f + TREND_LEAD && c.f > f - TRIP_HOLD);
      if (tripCities.length) {
        const v = [0, 0, 0];
        for (const c of tripCities) {
          const cv = toVec(c.ll);
          v[0] += cv[0];
          v[1] += cv[1];
          v[2] += cv[2];
        }
        [tLon, tLat] = toLonLat(v);
        conf = 1;
      }
      // Highlighted trips: follow each leg — round-the-world rides with the plane, others track the leg's midpoint
      const w = WINDOW_FRAMES.find((x) => f >= x.from && f < x.to);
      const ride = w?.key === 'rtw';
      if (w) {
        const legs = FLIGHTS.filter((x) => x.f >= w.from - 1 && x.f < w.to);
        const cur = legs.filter((x) => x.f <= f).pop() ?? legs[0];
        if (cur) {
          const p = Math.min(1, Math.max(0, (f - cur.f) / cur.fly));
          [tLon, tLat] = geoInterpolate(cur.from, cur.to)(ride ? p : 0.5 + 0.5 * p);
          // Between flights on a single trip, go along to each city reached by ground
          const here = trip && CITIES.filter((c) => c.f <= f && c.f > cur.f + cur.fly).pop();
          if (here) [tLon, tLat] = here.ll;
          conf = 1;
        }
      }
      if (ride) {
        lon += lonDelta(lon, tLon);
        lat = Math.max(-45, Math.min(60, tLat));
      } else {
        lon += SPIN_DEG * (1 - conf) + Math.max(-10, Math.min(10, lonDelta(lon, tLon) * 0.2 * conf));
        lat += (BASE_LAT + (Math.max(-15, Math.min(45, tLat * 0.7 + 8)) - BASE_LAT) * conf - lat) * 0.1;
      }
      keys.push({lon, lat, r: ride ? RIDE_R : TREND_R, cy: ride ? 1160 : w ? 1090 : 1000});
    }
    const S = 5;
    return keys.map((_, f) => {
      let lonS = 0;
      let latS = 0;
      let logR = 0;
      let cyS = 0;
      let wsum = 0;
      for (let k = -3 * S; k <= 3 * S; k++) {
        const key = keys[Math.min(Math.max(f + k, 0), keys.length - 1)];
        const wk = Math.exp(-((k / S) ** 2) / 2);
        lonS += key.lon * wk;
        latS += key.lat * wk;
        logR += Math.log(key.r) * wk;
        cyS += key.cy * wk;
        wsum += wk;
      }
      return {lon: lonS / wsum, lat: latS / wsum, r: Math.exp(logR / wsum), cy: cyS / wsum, tilt: TILT};
    });
  })();
  const OUTRO_CAM: Camera = {lon: -80, lat: 38, r: 390, cy: 980};
  const speedRunCamera = (frame: number): Camera => {
    if (frame < sweepEnd) return cameras[Math.max(0, Math.min(Math.floor(frame), cameras.length - 1))];
    const f = frame - sweepEnd;
    const settle = lerpCamera(cameras[sweepEnd - 1], OUTRO_CAM, f / 40);
    return {...settle, lon: settle.lon + Math.max(0, f - 20) * 0.9};
  };

  const firstYear = Number(period.from.slice(0, 4));
  const lastYear = Number(period.to.slice(0, 4));
  return {
    history,
    period,
    trip,
    label: periodLabel(period),
    firstYear,
    lastYear,
    // Within one calendar year the year never changes, so the HUD shows the month big instead
    singleYear: firstYear === lastYear,
    sweepEnd,
    duration,
    frameOfDay,
    dayAtFrame,
    dateAtFrame,
    WINDOW_FRAMES,
    FLIGHTS,
    TRACKS,
    TRAILS,
    COUNTRIES,
    CITIES,
    SPOT_VISITS: [] as {key: string; n: number; f: number}[],
    kmUpToFrame,
    speedRunCamera,
  };
};

export type Timing = ReturnType<typeof build>;
const cache = new WeakMap<History, Map<string, Timing>>();
export const makeTiming = (history: History, hl: Highlights, period: Period): Timing => {
  const key = JSON.stringify([hl, period]);
  const byHl = cache.get(history) ?? new Map<string, Timing>();
  cache.set(history, byHl);
  if (!byHl.has(key)) byHl.set(key, build(history, hl, period));
  return byHl.get(key)!;
};
export const TimingContext = createContext<Timing | null>(null);
export const useTiming = () => {
  const t = useContext(TimingContext);
  if (!t) throw new Error('useTiming needs a TimingContext provider');
  return t;
};
