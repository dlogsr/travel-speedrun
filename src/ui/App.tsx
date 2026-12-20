import {Player} from '@remotion/player';
import {canRenderMediaOnWeb, renderMediaOnWeb} from '@remotion/web-renderer';
import {useEffect, useMemo, useRef, useState} from 'react';
import type {Airports, History, ManualFlight} from '../core/extract';
import type {WorkerRequest, WorkerResponse} from '../core/worker';
import {FPS, HEIGHT, WIDTH, fmt, miles} from '../video/constants';
import {makeTiming, type Highlights} from '../video/speedrunTiming';
import {TravelStory, storyDuration, type TravelStoryProps} from '../video/SpeedRunStory';
import {DEMO_ROUTES, HeroGlobe, Stamps, type Stamp} from './Decor';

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
  // The hero globe shows sample routes until there's real data, then your own (longest first)
  const routes = useMemo(() => {
    if (!history) return DEMO_ROUTES;
    const flipped = (ll: [number, number]): [number, number] => [ll[1], ll[0]];
    return [...history.flights]
      .sort((a, b) => b.km - a.km)
      .slice(0, 90)
      .map((f) => [flipped(f.from), flipped(f.to)] as [[number, number], [number, number]]);
  }, [history]);
  // Passport stamps: countries by number of separate trips
  const stamps: Stamp[] = useMemo(() => {
    if (!history) return [];
    const by = new Map<string, {trips: number; first: string; last: string}>();
    for (const tr of history.tripsAbroad)
      for (const c of tr.countries) {
        const v = by.get(c) ?? {trips: 0, first: tr.start, last: tr.start};
        v.trips++;
        v.last = tr.start;
        by.set(c, v);
      }
    return [...by]
      .sort((a, b) => b[1].trips - a[1].trips)
      .slice(0, 6)
      .map(([country, v]) => {
        const [a, b] = [v.first.slice(0, 4), v.last.slice(0, 4)];
        return {country, trips: v.trips, years: a === b ? a : `${a}–${b}`};
      });
  }, [history]);
  const years = history ? Math.floor((history.nDays - 1) / 365.25) + 1 : 0;

  const line = (label: string, value: string) => (
    <div className="ledger-line" key={label}>
      <span>{label}</span>
      <i />
      <b>{value}</b>
    </div>
  );

  return (
    <div className="page">
      <div className="sheet">
        <div className="masthead">
          <span>TRAVEL SPEED RUN · FORM TSR-1</span>
          <span>PROCESSED ON THIS DEVICE — NOTHING IS UPLOADED</span>
        </div>

        <header className="title-block">
          <div className="globe-wrap">
            <HeroGlobe routes={routes} size={560} />
          </div>
          <div>
            <h1>
              Every trip you&rsquo;ve ever taken<span className="cursor">_</span>
            </h1>
            <p className="tagline">
              A log of every flight in your Google Maps Timeline, replayed on a spinning globe in under a minute. Typed up into a 9:16 video for
              your Story.
            </p>
          </div>
        </header>

        <div className="body">
          <ol className="form">
            <li>
              <h2>Your Timeline</h2>
              <label
                className={`field file ${files.length ? 'has' : ''}`}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  setFiles([...e.dataTransfer.files].filter((f) => f.name.toLowerCase().endsWith('.json')));
                }}
              >
                <input type="file" accept=".json,application/json" multiple onChange={(e) => setFiles([...(e.target.files ?? [])])} />
                <span className="label">file:</span>
                <span className="value">{files.length ? files.map((f) => `${f.name} (${(f.size / 1e6).toFixed(0)} MB)`).join(', ') : 'drop Timeline.json here'}</span>
                <span className="bracket">[ choose ]</span>
              </label>
              <details className="note">
                <summary>where do I get it?</summary>
                <p>
                  Google Maps on your phone → profile picture → Your Timeline → ⋮ → Export Timeline data (Android), or Settings → Personal content →
                  Export Timeline data (iPhone). Older Takeout “Semantic Location History” files work too.
                </p>
              </details>
            </li>

            <li>
              <h2>Flights it missed</h2>
              <p className="note">Older years, or trips with location off. Airport codes; time is optional.</p>
              {flights.length > 0 && (
                <div className="flight-head">
                  <span>date</span>
                  <span>from</span>
                  <span>to</span>
                  <span>time</span>
                </div>
              )}
              {flights.map((f, i) => (
                <div className="flight-row" key={i}>
                  <input type="date" value={f.date} onChange={(e) => setFlights(flights.map((x, j) => (j === i ? {...x, date: e.target.value} : x)))} />
                  {(['from', 'to'] as const).map((k) => (
                    <input
                      key={k}
                      className={`code ${badCode(f[k]) ? 'bad' : ''}`}
                      value={f[k]}
                      maxLength={3}
                      placeholder={k === 'from' ? 'JFK' : 'LHR'}
                      title={airports?.[f[k].toUpperCase()]?.[0]}
                      onChange={(e) => setFlights(flights.map((x, j) => (j === i ? {...x, [k]: e.target.value.toUpperCase()} : x)))}
                    />
                  ))}
                  <input type="time" value={f.time ?? ''} onChange={(e) => setFlights(flights.map((x, j) => (j === i ? {...x, time: e.target.value} : x)))} />
                  <button className="bracket x" aria-label="Remove flight" onClick={() => setFlights(flights.filter((_, j) => j !== i))}>
                    [x]
                  </button>
                </div>
              ))}
              <div className="row">
                <button className="bracket" onClick={() => setFlights([...flights, emptyRow()])}>
                  [ + add a flight ]
                </button>
                <details className="note paste">
                  <summary>[ paste a list ]</summary>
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
            </li>

            <li>
              <h2>Build it</h2>
              <button className="stamp-button" disabled={(!files.length && !validFlights.length) || !!status} onClick={build}>
                {status ?? (history ? 'Rebuild my map' : 'Build my map')}
              </button>
              {error && <p className="error">× {error}</p>}
            </li>

            {history && t && (
              <li className="review">
                <h2>Your travel, on record</h2>
                <div className="ledger">
                  {line('flights', fmt(t.flights))}
                  {line('miles', fmt(miles(t.km)))}
                  {line('countries', String(t.countries))}
                  {line('trips abroad', `${t.tripsAbroad} · ${t.daysAbroad} days`)}
                  {line('around the earth', `${(t.km / 40075).toFixed(1)}×`)}
                  {line('years', String(years))}
                </div>
                <p className="note">
                  {history.stats.inferred} flights were inferred from location jumps Google didn’t record; {history.stats.excluded} “flights” were
                  really drives, trains or GPS glitches.
                </p>
                <h3>Highlights</h3>
                <div className="checks">
                  {history.rtw.map((r, i) => (
                    <button key={i} className={`check gold ${rtwOn[i] ? 'on' : ''}`} onClick={() => setRtwOn(rtwOn.map((v, j) => (j === i ? !v : v)))}>
                      <span>[{rtwOn[i] ? 'x' : ' '}]</span> {r.title} — {r.subtitle}, {r.days} days
                    </button>
                  ))}
                  {history.spotlightCandidates.slice(0, 3).map((c) => (
                    <button key={c.cc} className={`check red ${spotCC === c.cc ? 'on' : ''}`} onClick={() => setSpotCC(spotCC === c.cc ? '' : c.cc)}>
                      <span>[{spotCC === c.cc ? 'x' : ' '}]</span> spotlight {c.name}, every trip in red ({c.trips.length})
                    </button>
                  ))}
                  <button className={`check ${counts ? 'on' : ''}`} onClick={() => setCounts(!counts)}>
                    <span>[{counts ? 'x' : ' '}]</span> show ×n on repeat visits
                  </button>
                </div>
              </li>
            )}
          </ol>

          <aside className="margin">
            <div className="photo">
              <div className="tape" />
              {props ? (
                <Player
                  component={TravelStory}
                  inputProps={props}
                  durationInFrames={duration}
                  fps={FPS}
                  compositionWidth={WIDTH}
                  compositionHeight={HEIGHT}
                  style={{width: '100%', aspectRatio: '9 / 16'}}
                  controls
                  loop
                  acknowledgeRemotionLicense
                />
              ) : (
                <div className="photo-empty">your video
                  <br />
                  goes here</div>
              )}
              <div className="caption">{props ? `fig. 1 — ${Math.round(duration / FPS)} seconds, 1080 × 1920` : 'fig. 1 — preview'}</div>
            </div>
            {props &&
              (!render || render.error ? (
                <>
                  <button className="stamp-button wide" onClick={exportVideo}>
                    Make my video
                  </button>
                  <p className="note center">a few minutes in Chrome on a computer — keep this tab open</p>
                  {render?.error && <p className="error">× {render.error}</p>}
                </>
              ) : render.url ? (
                <a className="stamp-button wide" href={render.url} download="travel-speedrun.mp4">
                  Download the video
                </a>
              ) : (
                <div className="typed-progress">
                  <span>rendering {'█'.repeat(Math.round(render.progress * 16)).padEnd(16, '░')} {Math.round(render.progress * 100)}%</span>
                  <button className="bracket x" aria-label="Stop" onClick={() => abort.current?.abort()}>
                    [stop]
                  </button>
                </div>
              ))}
            {stamps.length > 0 && <Stamps stamps={stamps} />}
          </aside>
        </div>

        <footer>
          — City names from <a href="https://www.geonames.org/">GeoNames</a> (CC BY 4.0) · airports from <a href="https://ourairports.com/">OurAirports</a> ·
          map from <a href="https://www.naturalearthdata.com/">Natural Earth</a> · video by <a href="https://www.remotion.dev/">Remotion</a> —
        </footer>
      </div>
    </div>
  );
};
