// Runs the heavy part off the main thread: parse the Timeline export(s), add typed-in flights, extract.
import {extract, manualToSegments, type Airports, type CityRow, type History, type ManualFlight} from './extract';
import {normalizeTimeline, type Seg} from './normalize';

export type WorkerRequest = {files: File[]; manual: ManualFlight[]; base: string};
export type WorkerResponse = {type: 'progress'; message: string} | {type: 'done'; history: History} | {type: 'error'; message: string};

let data: Promise<{cities: CityRow[]; airports: Airports}> | null = null;
const loadData = (base: string) =>
  (data ??= Promise.all([fetch(`${base}data/cities.json`).then((r) => r.json()), fetch(`${base}data/airports.json`).then((r) => r.json())]).then(
    ([cities, airports]) => ({cities, airports}),
  ));

const post = (m: WorkerResponse) => self.postMessage(m);

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  try {
    const {files, manual, base} = e.data;
    post({type: 'progress', message: 'Loading map data…'});
    const {cities, airports} = await loadData(base);
    const timeline: Seg[] = [];
    for (const file of files) {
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
    post({type: 'progress', message: 'Finding flights, trips and cities…'});
    const history = extract(timeline, manualToSegments(manual, airports), cities);
    post({type: 'done', history});
  } catch (err) {
    post({type: 'error', message: err instanceof Error ? err.message : String(err)});
  }
};
