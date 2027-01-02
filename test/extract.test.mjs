// npm test. Loads the TypeScript sources through Vite, so there's nothing extra to install.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, test} from 'node:test';
import {createServer} from 'vite';

const vite = await createServer({server: {middlewareMode: true, ws: false, watch: null}, appType: 'custom', logLevel: 'error', optimizeDeps: {noDiscovery: true}});
after(() => vite.close());
const {extract, haversineKm} = await vite.ssrLoadModule('/src/core/extract.ts');
const {normalizeTimeline} = await vite.ssrLoadModule('/src/core/normalize.ts');
const {makeTiming} = await vite.ssrLoadModule('/src/video/speedrunTiming.ts');
const {cuesFor} = await vite.ssrLoadModule('/src/video/soundCues.ts');
const {renderSound, SAMPLE_RATE} = await vite.ssrLoadModule('/src/video/sound.ts');
const reference = (f) => JSON.parse(fs.readFileSync(new URL(`../public/data/${f}.json`, import.meta.url), 'utf8'));
const [cities, airports] = [reference('cities'), reference('airports')];

// ---- A made-up traveler: lives in San Francisco, spends New Year in Tokyo and most of March in London ----
const SF = [37.7749, -122.4194];
const TOKYO = [35.6895, 139.6917];
const LONDON = [51.5074, -0.1278];
const at = (s) => Date.parse(`${s}Z`);
const stay = (from, to, ll) => ({start: at(from), end: at(to), visit: {ll}});
const fly = (from, to, a, b) => ({start: at(from), end: at(to), activity: {from: a, to: b, type: 'FLYING'}});
const TRAVELER = [
  stay('2019-06-01T00:00', '2019-12-28T18:00', SF),
  fly('2019-12-28T20:00', '2019-12-29T07:00', SF, TOKYO),
  stay('2019-12-29T09:00', '2020-01-04T06:00', TOKYO),
  fly('2020-01-04T08:00', '2020-01-04T18:00', TOKYO, SF),
  stay('2020-01-04T20:00', '2020-03-02T18:00', SF),
  fly('2020-03-02T20:00', '2020-03-03T06:00', SF, LONDON),
  stay('2020-03-03T08:00', '2020-03-29T08:00', LONDON),
  fly('2020-03-29T10:00', '2020-03-29T21:00', LONDON, SF),
  stay('2020-03-29T23:00', '2020-12-31T00:00', SF),
];
const run = (from, to) => extract(TRAVELER, [], cities, from ? {from, to} : null);
const namesOf = (h) => h.countries.map((c) => c.cc).sort();

test('a trip over New Year counts in both years', () => {
  const [y2019, y2020] = [run('2019-01-01', '2019-12-31'), run('2020-01-01', '2020-12-31')];
  assert.deepEqual(y2019.tripsAbroad.map((t) => t.start), ['2019-12-28']);
  assert.deepEqual(y2020.tripsAbroad.map((t) => t.start), ['2019-12-28', '2020-03-02']);
  // Each day and each flight belongs to one year only
  assert.equal(y2019.totals.daysAbroad + y2020.totals.daysAbroad, run().totals.daysAbroad);
  assert.equal(y2019.totals.flights + y2020.totals.flights, run().totals.flights);
});

test('starting a period mid-trip still finds the country and city you were in', () => {
  const h = run('2020-01-01', '2020-01-31');
  assert.deepEqual(namesOf(h), ['JP', 'US']);
  assert.equal(h.cities[0].name, 'Tokyo');
  assert.equal(h.cities[0].t, 0);
});

test("a month abroad doesn't change which country is home", () => {
  const h = run('2020-03-01', '2020-03-31');
  assert.equal(h.homeCC, 'US');
  assert.equal(h.totals.tripsAbroad, 1);
});

test('everything stays inside the period', () => {
  const h = run('2020-01-01', '2020-01-31');
  assert.equal(h.startDay, '2020-01-01');
  assert.ok(h.nDays <= 32);
  assert.ok([...h.flights, ...h.cities, ...h.countries].every((x) => x.t >= 0 && x.t < h.nDays));
  assert.equal(h.allTrips.length, 2);
});

test('a period with no data says so', () => {
  assert.throws(() => run('2015-01-01', '2015-12-31'), /No travel in that date range/);
});

test('a flight you take out is gone from everything but the list', () => {
  const all = run();
  const toLondon = all.flightLog.find((f) => f.to === 'London');
  const h = extract(TRAVELER, [], cities, null, [toLondon.id]);
  assert.equal(h.totals.flights, all.totals.flights - 1);
  assert.equal(h.totals.flightKm, all.totals.flightKm - toLondon.km);
  assert.deepEqual(h.tripsAbroad.map((t) => t.title), ['Japan']);
  assert.deepEqual(h.flightLog.filter((f) => f.removed).map((f) => f.id), [toLondon.id]);
  // Same id when a single period is picked
  assert.ok(run('2020-03-01', '2020-03-31').flightLog.some((f) => f.id === toLondon.id));
});

// ---- Flights Google logged wrong: started late, ended early, or never happened ----
const SFO = [37.6213, -122.379];
const drive = (from, to, a, b) => ({start: at(from), end: at(to), activity: {from: a, to: b, type: 'IN_PASSENGER_VEHICLE', meters: 1000 * haversineKm(a, b)}});
const only = (segs) => {
  const h = extract([stay('2019-05-01T00:00', '2019-05-09T00:00', SF), ...segs], [], cities, null, [], airports);
  return {...h, legs: h.flightLog.map((f) => `${f.from} > ${f.to}`)};
};

test('a flight that Google ended early reaches where it really landed', () => {
  const [SHASTA, KELSO, SEATAC] = [[41.256, -122.38], [46.408, -122.725], [47.45, -122.309]];
  const h = only([
    fly('2019-05-10T20:00', '2019-05-10T20:53', SFO, SHASTA),
    drive('2019-05-10T21:08', '2019-05-10T21:41', SHASTA, KELSO),
    drive('2019-05-10T21:51', '2019-05-10T22:02', KELSO, SEATAC),
    stay('2019-05-10T22:10', '2019-05-12T00:00', SEATAC),
  ]);
  assert.deepEqual(h.legs, ['San Francisco > Seattle']);
  assert.ok(Math.abs(h.totals.km - h.totals.flightKm) < 2, "the rest of the flight isn't counted again as a drive");
});

test('a flight that Google started late leaves from where you were', () => {
  const MAMMOTH = [37.76, -119.091];
  const h = only([
    {start: at('2019-05-10T20:00'), end: at('2019-05-10T20:34'), path: [{t: at('2019-05-10T20:10'), ll: SFO}, {t: at('2019-05-10T20:34'), ll: SFO}]},
    fly('2019-05-10T21:01', '2019-05-11T00:48', MAMMOTH, [33.6407, -84.4277]),
  ]);
  assert.deepEqual(h.legs, ['San Francisco > Atlanta']);
});

test("a flight home from somewhere you never were doesn't count", () => {
  const h = only([
    stay('2019-05-10T12:00', '2019-05-10T20:09', LAX),
    fly('2019-05-10T20:13', '2019-05-10T22:07', [59.269, 12.253], LAX),
    stay('2019-05-10T22:10', '2019-05-11T12:00', LAX),
  ]);
  assert.ok(!h.legs.some((l) => !l.startsWith('San Francisco')), h.legs.join('; '));
});

const LAX = [33.9416, -118.4085];
const sightings = (...pts) => ({start: at(pts[0][0]), end: at(pts.at(-1)[0]), path: pts.map(([t, ll]) => ({t: at(t), ll}))});

test('a flight Google called a drive is found, and its miles count once', () => {
  const h = only([
    sightings(['2019-05-10T20:00', SFO], ['2019-05-10T21:20', LAX]),
    drive('2019-05-10T20:00', '2019-05-10T21:20', SFO, LAX),
    stay('2019-05-10T21:30', '2019-05-12T00:00', LAX),
  ]);
  assert.deepEqual(h.legs, ['San Francisco > Los Angeles']);
  assert.ok(Math.abs(h.totals.km - h.totals.flightKm) < 2);
  // ...but a real drive between the two airports isn't a flight
  const slow = only([sightings(['2019-05-10T12:00', SFO], ['2019-05-10T18:00', LAX]), drive('2019-05-10T12:00', '2019-05-10T18:00', SFO, LAX)]);
  assert.deepEqual(slow.legs, []);
  assert.ok(slow.totals.km > 500);
});

test('impossible ground trips add no miles', () => {
  const h = only([
    {start: at('2019-05-10T12:00'), end: at('2019-05-10T12:06'), activity: {from: LAX, to: [36.1, -102.7], type: 'WALKING', meters: 1434e3}},
    {start: at('2019-05-10T13:00'), end: at('2019-05-10T13:12'), activity: {from: LAX, to: [33.95, -118.39], type: 'IN_PASSENGER_VEHICLE', meters: 1200e3}},
  ]);
  assert.ok(h.totals.km < 5, `${h.totals.km} km`);
});

test('a small airport gets its name', () => {
  assert.deepEqual(only([fly('2019-05-10T20:00', '2019-05-10T22:10', SFO, [39.2232, -106.8688])]).legs, ['San Francisco > Aspen']);
});

test('the soundtrack follows the picture and never clips', () => {
  const timing = makeTiming(run(), {rtw: [], spotlight: null, trip: null}, {from: '2019-06-01', to: '2020-12-31'});
  const cues = cuesFor(timing);
  assert.deepEqual(cues.filter((c) => c.kind === 'city').map((c) => c.f), timing.CITIES.filter((c) => !c.commute).map((c) => c.f));
  assert.equal(cues.filter((c) => c.kind === 'country').length, 2); // Japan and the UK, not home
  const [left, right] = renderSound(cues, timing.duration);
  assert.equal(left.length, Math.round((timing.duration * SAMPLE_RATE) / 30));
  let peak = 0;
  for (const ch of [left, right]) for (const v of ch) peak = Math.max(peak, Math.abs(v));
  assert.ok(peak > 0.05 && peak <= 0.81, `peak ${peak}`);
  // Silent until the first arrival
  assert.ok(left.subarray(0, Math.floor((Math.min(...cues.map((c) => c.f)) - 1) * (SAMPLE_RATE / 30))).every((v) => v === 0));
});

// ---- Your own record, if it's here. Location history is never committed, so this skips everywhere else. ----
const DIR = process.env.RECORD_DIR ?? path.resolve(import.meta.dirname, '../..');
const RECORD = ['Timeline (9).json', 'pre-timeline.json', 'my-flight-record.json'].map((f) => path.join(DIR, f));
test('reproduces the hand-checked flight record', {skip: RECORD.every((f) => fs.existsSync(f)) ? false : 'no record here'}, () => {
  const [timeline, pre, record] = RECORD.map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
  const segs = normalizeTimeline(timeline);
  const manual = normalizeTimeline(pre).map((s) => ({...s, manual: true}));
  const all = extract(segs, manual, cities, null, [], airports);
  assert.equal(all.totals.flights, record.totals.flights);
  assert.equal(all.totals.flightKm, record.totals.flightKm);
  assert.equal(all.totals.countries, record.totals.countries);

  const T0 = Date.parse(all.startDay);
  const left = [...record.flights];
  for (const f of all.flights) {
    const i = left.findIndex(
      (r) => Math.abs(T0 + f.t * 864e5 - Date.parse(r.departUTC)) < 864e5 && haversineKm(f.from, r.fromLatLng) < 150 && haversineKm(f.to, r.toLatLng) < 150,
    );
    assert.ok(i >= 0, `not in the record: ${new Date(T0 + f.t * 864e5).toISOString()} ${f.from} → ${f.to}`);
    left.splice(i, 1);
  }
  assert.equal(left.length, 0);

  // Every year on its own agrees with the whole
  assert.equal(new Set(all.flightLog.map((f) => f.id)).size, all.flightLog.length, 'every flight has its own id');
  let flights = 0;
  let daysAbroad = 0;
  const ids = [];
  for (let y = 2007; y <= 2026; y++) {
    const h = extract(segs, manual, cities, {from: `${y}-01-01`, to: `${y}-12-31`}, [], airports);
    assert.equal(h.homeCC, 'US', `home in ${y}`);
    assert.deepEqual(h.tripsAbroad, all.tripsAbroad.filter((t) => t.start.slice(0, 4) <= `${y}` && t.end.slice(0, 4) >= `${y}`), `trips in ${y}`);
    flights += h.totals.flights;
    ids.push(...h.flightLog.map((f) => f.id));
    daysAbroad += h.totals.daysAbroad;
  }
  assert.equal(flights, all.totals.flights);
  assert.deepEqual(ids, all.flightLog.map((f) => f.id));
  assert.equal(daysAbroad, all.totals.daysAbroad);
});
