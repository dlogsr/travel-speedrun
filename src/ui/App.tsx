import {Player} from '@remotion/player';
import {canRenderMediaOnWeb, renderMediaOnWeb} from '@remotion/web-renderer';
import {useEffect, useMemo, useRef, useState} from 'react';
import type {Airports, History, ManualFlight} from '../core/extract';
import type {WorkerRequest, WorkerResponse} from '../core/worker';
import {FPS, HEIGHT, WIDTH, fmt, miles} from '../video/constants';
import {makeTiming, type Highlights} from '../video/speedrunTiming';
import {TravelStory, storyDuration, type TravelStoryProps} from '../video/SpeedRunStory';

const BASE = import.meta.env.BASE_URL;
const FLIGHTS_KEY = 'travel-speedrun:flights';

const emptyRow = (): ManualFlight => ({date: '', from: '', to: '', time: ''});
// "2019-05-04, JFK, LHR[, 18:30]" per line (commas, tabs or spaces)
const parsePasted = (text: string): ManualFlight[] =>
  text
    .split('\n')
    .map((l) => l.trim().split(/[\s,\t]+/))
    .filter((p) => p.length >= 3 && /^\d{4}-\d{2}-\d{2}$/.test(p[0]))
    .map(([date, from, to, time]) => ({date, from: from.toUpperCase(), to: to.toUpperCase(), time: time ?? ''}));

export const App: React.FC = () => {
  const [files, setFiles] = useState<File[]>([]);
  const [flights, setFlights] = useState<ManualFlight[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(FLIGHTS_KEY) ?? '[]');
    } catch {
      return [];
    }
  });
  const [airports, setAirports] = useState<Airports | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [rtwOn, setRtwOn] = useState<boolean[]>([]);
  const [spotCC, setSpotCC] = useState<string>('');
  const [counts, setCounts] = useState(true);
  const [render, setRender] = useState<{progress: number; url?: string; error?: string} | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    fetch(`${BASE}data/airports.json`).then((r) => r.json()).then(setAirports);
  }, []);
  useEffect(() => localStorage.setItem(FLIGHTS_KEY, JSON.stringify(flights.filter((f) => f.date || f.from || f.to))), [flights]);

  const badCode = (code: string) => code.length === 3 && airports && !airports[code.toUpperCase()];
  const validFlights = flights.filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(f.date) && airports?.[f.from.toUpperCase()] && airports?.[f.to.toUpperCase()]);

  const build = () => {
    setError(null);
    setHistory(null);
    setRender(null);
    const worker = new Worker(new URL('../core/worker.ts', import.meta.url), {type: 'module'});
    worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const m = e.data;
      if (m.type === 'progress') setStatus(m.message);
      else {
        worker.terminate();
        setStatus(null);
        if (m.type === 'error') setError(m.message);
        else {
          setHistory(m.history);
          setRtwOn(m.history.rtw.map(() => true));
          setSpotCC(m.history.spotlightCandidates[0]?.cc ?? '');
        }
      }
    };
    worker.postMessage({files, manual: validFlights, base: BASE} satisfies WorkerRequest);
  };

  const highlights: Highlights | null = useMemo(() => {
    if (!history) return null;
    const spot = history.spotlightCandidates.find((c) => c.cc === spotCC);
    return {rtw: history.rtw.filter((_, i) => rtwOn[i]), spotlight: spot ? {name: spot.name, trips: spot.trips} : null};
  }, [history, rtwOn, spotCC]);
  const props: TravelStoryProps | null = history && highlights ? {history, highlights, counts} : null;
  const duration = history && highlights ? storyDuration(makeTiming(history, highlights)) : 1;

  const exportVideo = async () => {
    if (!props) return;
    const check = await canRenderMediaOnWeb({width: WIDTH, height: HEIGHT, container: 'mp4', videoCodec: 'h264', muted: true});
    if (!check.canRender) {
      setRender({progress: 0, error: check.issues.map((i) => i.message).join(' ') || "This browser can't make videos. Try Chrome on a computer."});
      return;
    }
    abort.current = new AbortController();
    setRender({progress: 0});
    try {
      const result = await renderMediaOnWeb({
        composition: {id: 'TravelStory', component: TravelStory, durationInFrames: duration, fps: FPS, width: WIDTH, height: HEIGHT, defaultProps: props},
        inputProps: props,
        container: 'mp4',
        videoCodec: 'h264',
        muted: true,
        signal: abort.current.signal,
        onProgress: (p) => setRender((r) => ({...r, progress: p.progress})),
      });
      const blob = await result.getBlob();
      setRender({progress: 1, url: URL.createObjectURL(blob)});
    } catch (err) {
      setRender({progress: 0, error: abort.current.signal.aborted ? 'Stopped.' : err instanceof Error ? err.message : String(err)});
    }
  };

  const t = history?.totals;
  return (
    <main>
      <header>
        <h1>Travel speed run</h1>
        <p className="muted">
          Turn your Google Maps Timeline and flights into a 9:16 globe video. Everything runs in your browser — your location history never
          leaves this device.
        </p>
      </header>

      <section>
        <h2>1. Your Timeline</h2>
        <p className="muted small">
          In Google Maps on your phone: profile picture → <b>Your Timeline</b> → ⋮ → <b>Export Timeline data</b> (Android), or Settings → Personal
          content → <b>Export Timeline data</b> (iPhone). Older Takeout “Semantic Location History” files work too. Optional if you add flights
          below.
        </p>
        <label className="drop">
          <input type="file" accept=".json,application/json" multiple onChange={(e) => setFiles([...(e.target.files ?? [])])} />
          {files.length ? files.map((f) => `${f.name} (${(f.size / 1e6).toFixed(0)} MB)`).join(', ') : 'Choose Timeline.json (or drop it here)'}
        </label>
      </section>

      <section>
        <h2>2. Flights</h2>
        <p className="muted small">
          Add trips the Timeline is missing (older years, or when location was off). Airport codes like SFO → NRT; time is local departure and
          optional.
        </p>
        <table className="flights">
          <thead>
            <tr>
              <th>Date</th>
              <th>From</th>
              <th>To</th>
              <th>Time</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {flights.map((f, i) => (
              <tr key={i}>
                {(['date', 'from', 'to', 'time'] as const).map((k) => (
                  <td key={k}>
                    <input
                      value={f[k] ?? ''}
                      type={k === 'date' ? 'date' : k === 'time' ? 'time' : 'text'}
                      maxLength={k === 'from' || k === 'to' ? 3 : undefined}
                      placeholder={k === 'from' ? 'SFO' : k === 'to' ? 'NRT' : undefined}
                      className={(k === 'from' || k === 'to') && badCode(f[k]) ? 'bad' : ''}
                      title={k === 'from' || k === 'to' ? airports?.[f[k].toUpperCase()]?.[0] : undefined}
                      onChange={(e) => setFlights(flights.map((x, j) => (j === i ? {...x, [k]: k === 'from' || k === 'to' ? e.target.value.toUpperCase() : e.target.value} : x)))}
                    />
                  </td>
                ))}
                <td>
                  <button className="link" onClick={() => setFlights(flights.filter((_, j) => j !== i))}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="row">
          <button onClick={() => setFlights([...flights, emptyRow()])}>Add flight</button>
          <details>
            <summary>Paste a list</summary>
            <textarea
              placeholder={'2019-05-04, JFK, LHR, 18:30\n2019-05-12, LHR, JFK'}
              onBlur={(e) => {
                const rows = parsePasted(e.target.value);
                if (rows.length) setFlights([...flights.filter((f) => f.date || f.from || f.to), ...rows]);
                e.target.value = '';
              }}
            />
          </details>
        </div>
      </section>

      <section>
        <button className="primary" disabled={(!files.length && !validFlights.length) || !!status} onClick={build}>
          {status ?? 'Build my map'}
        </button>
        {error && <p className="error">{error}</p>}
      </section>

      {history && t && highlights && props && (
        <>
          <section>
            <h2>3. Review</h2>
            <div className="stats">
              <div>
                <b>{fmt(t.flights)}</b>
                <span>flights</span>
              </div>
              <div>
                <b>{fmt(miles(t.km))}</b>
                <span>miles</span>
              </div>
              <div>
                <b>{t.countries}</b>
                <span>countries</span>
              </div>
              <div>
                <b>{t.tripsAbroad}</b>
                <span>trips abroad</span>
              </div>
            </div>
            <p className="muted small">
              {history.stats.inferred} flights were inferred from location jumps Google didn’t record; {history.stats.excluded} “flights” were dropped
              as drives, trains or GPS glitches.
            </p>
            {history.rtw.length > 0 && (
              <div className="option">
                <h3>Round-the-world trips (gold, slow motion)</h3>
                {history.rtw.map((r, i) => (
                  <label key={i}>
                    <input type="checkbox" checked={rtwOn[i] ?? false} onChange={(e) => setRtwOn(rtwOn.map((v, j) => (j === i ? e.target.checked : v)))} />
                    {r.subtitle} · {r.days} days
                  </label>
                ))}
              </div>
            )}
            <div className="option">
              <h3>Spotlight country (red, every trip called out)</h3>
              <select value={spotCC} onChange={(e) => setSpotCC(e.target.value)}>
                <option value="">None</option>
                {history.spotlightCandidates.map((c) => (
                  <option key={c.cc} value={c.cc}>
                    {c.name} · {c.trips.length} trips
                  </option>
                ))}
              </select>
            </div>
            <div className="option">
              <label>
                <input type="checkbox" checked={counts} onChange={(e) => setCounts(e.target.checked)} /> Show “×n” on repeat visits
              </label>
            </div>
          </section>

          <section>
            <h2>4. Preview</h2>
            <div className="player">
              <Player
                component={TravelStory}
                inputProps={props}
                durationInFrames={duration}
                fps={FPS}
                compositionWidth={WIDTH}
                compositionHeight={HEIGHT}
                style={{width: 360, height: 640}}
                controls
                loop
                acknowledgeRemotionLicense
              />
            </div>
          </section>

          <section>
            <h2>5. Download</h2>
            {!render || render.error ? (
              <>
                <button className="primary" onClick={exportVideo}>
                  Make MP4 ({Math.round(duration / FPS)}s)
                </button>
                <p className="muted small">Takes a few minutes in Chrome on a computer. Keep this tab open.</p>
                {render?.error && <p className="error">{render.error}</p>}
              </>
            ) : render.url ? (
              <a className="primary button" href={render.url} download="travel-speedrun.mp4">
                Download travel-speedrun.mp4
              </a>
            ) : (
              <div className="row">
                <progress value={render.progress} max={1} />
                <span>{Math.round(render.progress * 100)}%</span>
                <button className="link" onClick={() => abort.current?.abort()}>
                  Stop
                </button>
              </div>
            )}
          </section>
        </>
      )}
      <footer className="muted small">
        City names from <a href="https://www.geonames.org/">GeoNames</a> (CC BY 4.0), airports from{' '}
        <a href="https://ourairports.com/">OurAirports</a>, map from <a href="https://www.naturalearthdata.com/">Natural Earth</a>. Video made
        with <a href="https://www.remotion.dev/">Remotion</a>.
      </footer>
    </main>
  );
};
