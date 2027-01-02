// Runs the heavy part off the main thread. The Timeline file(s) are parsed once and kept here; each date range
// the user picks re-runs extraction (about a second, vs. re-reading a 100 MB file).
import {extract, manualToSegments, type Airports, type CityRow, type History, type ManualFlight, type Range} from './extract';
import {normalizeTimeline, type Seg} from './normalize';

export type WorkerRequest =
  | {type: 'load'; files: File[]; base: string}
  | {type: 'extract'; manual: ManualFlight[]; range: Range | null; removed: string[]};
export type WorkerResponse =
  | {type: 'progress'; message: string}
  | {type: 'loaded'; span: Range | null} // dates the Timeline covers (null with no Timeline)
  | {type: 'done'; history: History; range: Range | null}
  | {type: 'error'; message: string};

let data: Promise<{cities: CityRow[]; airports: Airports}> | null = null;
let base = '/';
const loadData = () =>
  (data ??= Promise.all([fetch(`${base}data/cities.json`).then((r) => r.json()), fetch(`${base}data/airports.json`).then((r) => r.json())]).then(
    ([cities, airports]) => ({cities, airports}),
  ));
let timeline: Seg[] = [];

const post = (m: WorkerResponse) => self.postMessage(m);
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  try {
    const req = e.data;
    if (req.type === 'load') {
      base = req.base;
      post({type: 'progress', message: 'Loading map data…'});
      await loadData();
      timeline = [];
      for (const file of req.files) {
        post({type: 'progress', message: `Reading ${file.name} (${(file.size / 1e6).toFixed(0)} MB)…`});
        let json: unknown;
        try {
          json = JSON.parse(await file.text());
        } catch {
          throw new Error(`${file.name} isn't valid JSON.`);
        }
        // No push(...big): 80k+ segments would overflow the call stack in browsers
        for (const seg of normalizeTimeline(json)) timeline.push(seg);
      }
      let lo = Infinity;
      let hi = -Infinity;
      for (const s of timeline) {
        if (s.start < lo) lo = s.start;
        if (s.end > hi) hi = s.end;
      }
      post({type: 'loaded', span: timeline.length ? {from: day(lo), to: day(hi)} : null});
      return;
    }
    post({type: 'progress', message: 'Finding flights, trips and cities…'});
    const {cities, airports} = await loadData();
    post({type: 'done', history: extract(timeline, manualToSegments(req.manual, airports), cities, req.range, req.removed, airports), range: req.range});
  } catch (err) {
    post({type: 'error', message: err instanceof Error ? err.message : String(err)});
  }
};
