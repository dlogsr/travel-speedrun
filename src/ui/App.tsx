import {Player} from '@remotion/player';
import {canRenderMediaOnWeb, renderMediaOnWeb} from '@remotion/web-renderer';
import {useEffect, useMemo, useRef, useState} from 'react';
import type {Airports, History, ManualFlight, Range, TripAbroad} from '../core/extract';
import type {WorkerRequest, WorkerResponse} from '../core/worker';
import {FPS, HEIGHT, WIDTH, fmt, miles} from '../video/constants';
import {makeTiming, periodLabel, type Highlights, type Period} from '../video/speedrunTiming';
import {renderSound, toWav} from '../video/sound';
import {TravelStory, storyDuration, type TravelStoryProps} from '../video/SpeedRunStory';
import {FlightList} from './FlightList';
import {DEMO_ROUTES, HeroGlobe, Stamps, type Stamp} from './Decor';

const BASE = import.meta.env.BASE_URL;
const FLIGHTS_KEY = 'travel-speedrun:flights';
const OUTDATED = 'outdated'; // why a render was stopped, when it wasn't the user
const REMOVED_KEY = 'travel-speedrun:removed';
// A saved list, or empty if there's none (or it's unreadable)
const saved = <T,>(key: string): T[] => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '[]');
  } catch {
    return [];
  }
};

const emptyRow = (): ManualFlight => ({date: '', from: '', to: '', time: ''});
// "2019-05-04, JFK, LHR[, 18:30]" per line (commas, tabs or spaces)
const parsePasted = (text: string): ManualFlight[] =>
  text
    .split('\n')
    .map((l) => l.trim().split(/[\s,\t]+/))
    .filter((p) => p.length >= 3 && /^\d{4}-\d{2}-\d{2}$/.test(p[0]))
    .map(([date, from, to, time]) => ({date, from: from.toUpperCase(), to: to.toUpperCase(), time: time ?? ''}));

// Period picker: 'all', a year like '2026', 'custom' (month to month), or one trip abroad ('trip:2019-12-23:2020-01-03')
type Choice = string;
const tripChoice = (r: {start: string; end: string}): Choice => `trip:${r.start}:${r.end}`;
// "Tokyo → Sapporo": the stops between leaving home and landing back
const stopsOf = (tr: TripAbroad) => {
  const stops = tr.route.slice(1, -1).filter((c, i, all) => c !== '?' && c !== all[i - 1]);
  return stops.length > 5 ? `${stops.slice(0, 4).join(' → ')} → …` : stops.join(' → ');
};
const lastOfMonth = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};
const toRange = (choice: Choice, custom: {from: string; to: string}): Range | null => {
  if (/^\d{4}$/.test(choice)) return {from: `${choice}-01-01`, to: `${choice}-12-31`};
  if (choice.startsWith('trip:')) {
    const [, from, to] = choice.split(':');
    return {from, to};
  }
  if (choice === 'custom' && custom.from && custom.to && custom.from <= custom.to) return {from: `${custom.from}-01`, to: lastOfMonth(custom.to)};
  return null;
};

export const App: React.FC = () => {
  const [files, setFiles] = useState<File[]>([]);
  const [flights, setFlights] = useState<ManualFlight[]>(() => saved(FLIGHTS_KEY));
  const [removed, setRemoved] = useState<string[]>(() => saved(REMOVED_KEY)); // ids of flights that never happened
  const [airports, setAirports] = useState<Airports | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [trips, setTrips] = useState<TripAbroad[]>([]); // every trip abroad in the data, for the picker
  const [built, setBuilt] = useState<Range | null>(null); // the range `history` covers
  const [rtwOn, setRtwOn] = useState<boolean[]>([]);
  const [spotCC, setSpotCC] = useState<string>('');
  const [counts, setCounts] = useState(true);
  const [sound, setSound] = useState(true);
  const [render, setRender] = useState<{progress: number; url?: string; error?: string} | null>(null);
  const abort = useRef<AbortController | null>(null);
  const worker = useRef<Worker | null>(null);
  const builtKey = useRef<string | null>(null); // the period the highlight choices belong to
  const [span, setSpan] = useState<Range | null>(null); // what the loaded Timeline covers
  const [loaded, setLoaded] = useState(false);
  const [choice, setChoice] = useState<Choice>('all');
  const [custom, setCustom] = useState({from: '', to: ''});
  const range = toRange(choice, custom);
  const rangeKey = JSON.stringify(range);
  const extractKey = JSON.stringify([range, removed]);

  useEffect(() => {
    fetch(`${BASE}data/airports.json`).then((r) => r.json()).then(setAirports);
  }, []);
  useEffect(() => localStorage.setItem(FLIGHTS_KEY, JSON.stringify(flights.filter((f) => f.date || f.from || f.to))), [flights]);

  useEffect(() => localStorage.setItem(REMOVED_KEY, JSON.stringify(removed)), [removed]);

  const badCode = (code: string) => code.length === 3 && airports && !airports[code.toUpperCase()];
  const validFlights = flights.filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(f.date) && airports?.[f.from.toUpperCase()] && airports?.[f.to.toUpperCase()]);

  // Dates the data covers: the Timeline plus any manual flights
  const fullSpan: Range | null = useMemo(() => {
    const days = validFlights.map((f) => f.date).sort();
    const lo = [span?.from, days[0]].filter(Boolean).sort()[0];
    const hi = [span?.to, days[days.length - 1]].filter(Boolean).sort().pop();
    return lo && hi ? {from: lo, to: hi} : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [span, JSON.stringify(validFlights)]);
  const yearsInSpan = fullSpan ? Array.from({length: +fullSpan.to.slice(0, 4) - +fullSpan.from.slice(0, 4) + 1}, (_, i) => String(+fullSpan.to.slice(0, 4) - i)) : [];

  const extractRange = (r: Range | null) => {
    setError(null);
    worker.current?.postMessage({type: 'extract', manual: validFlights, range: r, removed} satisfies WorkerRequest);
  };

  const build = () => {
    setError(null);
    setHistory(null);
    setRender(null);
    setLoaded(false);
    builtKey.current = null;
    worker.current?.terminate();
    const w = new Worker(new URL('../core/worker.ts', import.meta.url), {type: 'module'});
    worker.current = w;
    w.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const m = e.data;
      if (m.type === 'progress') setStatus(m.message);
      else if (m.type === 'loaded') {
        setSpan(m.span);
        setLoaded(true);
        w.postMessage({type: 'extract', manual: validFlights, range, removed} satisfies WorkerRequest);
      } else {
        setStatus(null);
        if (m.type === 'error') {
          setError(m.message);
          setHistory(null);
        }
        else {
          setHistory(m.history);
          setTrips(m.history.allTrips);
          setBuilt(m.range);
          // Taking out a flight keeps the highlights you picked; a new period starts over
          const key = JSON.stringify(m.range);
          const same = builtKey.current === key;
          builtKey.current = key;
          const {rtw, spotlightCandidates} = m.history;
          setRtwOn((on) => (same && on.length === rtw.length ? on : rtw.map(() => true)));
          setSpotCC((cc) => (same && (!cc || spotlightCandidates.some((c) => c.cc === cc)) ? cc : (spotlightCandidates[0]?.cc ?? '')));
        }
      }
    };
    w.postMessage({type: 'load', files, base: BASE} satisfies WorkerRequest);
  };
  useEffect(() => () => worker.current?.terminate(), []);
  // A new period, or taking out a flight, re-runs extraction on the already-loaded Timeline
  const lastKey = useRef(extractKey);
  useEffect(() => {
    if (!loaded || lastKey.current === extractKey) return;
    lastKey.current = extractKey;
    extractRange(range);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extractKey, loaded]);
  useEffect(() => {
    if (!loaded) lastKey.current = extractKey;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  const trip = (built && choice === tripChoice({start: built.from, end: built.to}) && trips.find((tr) => tripChoice(tr) === choice)) || null;
  // Taking out a flight can end the picked trip (no way there, no trip): go back to all time
  useEffect(() => {
    if (history && built && choice === tripChoice({start: built.from, end: built.to}) && !trip) setChoice('all');
  }, [history, built, choice, trip]);
  const highlights: Highlights | null = useMemo(() => {
    if (!history) return null;
    if (trip) return {rtw: [], spotlight: null, trip: {title: trip.title, subtitle: stopsOf(trip), days: trip.days}};
    const spot = history.spotlightCandidates.find((c) => c.cc === spotCC);
    return {rtw: history.rtw.filter((_, i) => rtwOn[i]), spotlight: spot ? {name: spot.name, trips: spot.trips} : null, trip: null};
  }, [history, rtwOn, spotCC, trip]);
  // The period the video covers: the picked range, trimmed to the dates there's data for
  const period: Period | null = useMemo(() => {
    if (!history) return null;
    const end = new Date(Date.parse(history.startDay) + (history.nDays - 1) * 864e5).toISOString().slice(0, 10);
    const data = fullSpan ?? {from: history.startDay, to: end};
    if (!range) return data;
    return {from: range.from > data.from ? range.from : data.from, to: range.to < data.to ? range.to : data.to};
  }, [history, fullSpan, rangeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const label = period ? periodLabel(period) : '';
  const timing = history && highlights && period ? makeTiming(history, highlights, period) : null;
  const duration = timing ? storyDuration(timing) : 1;
  const soundUrl = useMemo(() => (sound && timing ? URL.createObjectURL(toWav(renderSound(timing, duration))) : null), [sound, timing, duration]);
  useEffect(() => () => void (soundUrl && URL.revokeObjectURL(soundUrl)), [soundUrl]);
  const props: TravelStoryProps | null = history && highlights && period ? {history, highlights, counts, period, soundUrl} : null;

  // Any change makes the finished video, or the one being made, out of date
  useEffect(() => {
    abort.current?.abort(OUTDATED);
    setRender(null);
  }, [history, highlights, counts, sound]);

  const exportVideo = async () => {
    if (!props) return;
    const check = await canRenderMediaOnWeb({width: WIDTH, height: HEIGHT, container: 'mp4', videoCodec: 'h264', audioCodec: 'aac', muted: !soundUrl});
    if (!check.canRender) {
      setRender({progress: 0, error: check.issues.map((i) => i.message).join(' ') || "This browser can't make videos. Try Chrome on a computer."});
      return;
    }
    const {signal} = (abort.current = new AbortController());
    setRender({progress: 0});
    try {
      const result = await renderMediaOnWeb({
        composition: {id: 'TravelStory', component: TravelStory, durationInFrames: duration, fps: FPS, width: WIDTH, height: HEIGHT, defaultProps: props},
        inputProps: props,
        container: 'mp4',
        videoCodec: 'h264',
        audioCodec: 'aac',
        muted: !soundUrl,
        signal,
        onProgress: (p) => !signal.aborted && setRender((r) => ({...r, progress: p.progress})),
      });
      const blob = await result.getBlob();
      if (signal.aborted) return;
      setRender({progress: 1, url: URL.createObjectURL(blob)});
    } catch (err) {
      if (signal.reason === OUTDATED) return;
      setRender({progress: 0, error: signal.aborted ? 'Stopped.' : err instanceof Error ? err.message : String(err)});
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
  const allTime = !range;
  const labelCase = label.toLowerCase().replace(/\b[a-z]{3}\b/g, (m) => m[0].toUpperCase() + m.slice(1)); // "Dec 2019 – Jan 2020"
  const slug = (trip ? `${trip.title} ${label}` : label).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const fileName = `travel-${allTime ? 'speedrun' : slug}.mp4`;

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
              {trip ? <>{trip.title}, {labelCase}</> : history && !allTime ? <>Every trip of {labelCase}</> : <>Every trip you&rsquo;ve ever taken</>}
              <span className="cursor">_</span>
            </h1>
            <p className="tagline">
              A log of every flight in your Google Maps Timeline — all of it, or just one year — replayed on a spinning globe in under a minute.
              Typed up into a 9:16 video for your Story.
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
                  <b>iPhone:</b> Google Maps app → profile picture → Settings → Location &amp; Privacy → Export Timeline data, then save the JSON file
                  from the share sheet (e.g. Save to Files).
                </p>
                <p>
                  <b>Android:</b> Google Maps → profile picture → Your Timeline → ⋮ → Export Timeline data.
                </p>
                <p>Older Takeout “Semantic Location History” files work too.</p>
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
              {loaded && fullSpan && (
                <div className="period">
                  <label className="field has">
                    <span className="label">period:</span>
                    <select value={choice} onChange={(e) => setChoice(e.target.value)} aria-label="Period">
                      <option value="all">all time ({periodLabel(fullSpan)})</option>
                      {yearsInSpan.map((y) => (
                        <option key={y} value={y}>
                          {y} only
                        </option>
                      ))}
                      <option value="custom">custom…</option>
                      {trips.length > 0 && (
                        <optgroup label="one trip">
                          {[...trips].reverse().map((tr) => (
                            <option key={tr.start} value={tripChoice(tr)}>
                              {tr.title}, {periodLabel({from: tr.start, to: tr.end}).toLowerCase()} ({tr.days} {tr.days === 1 ? 'day' : 'days'})
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  </label>
                  {choice === 'custom' && (
                    <div className="row">
                      <input type="month" aria-label="From" value={custom.from} min={fullSpan.from.slice(0, 7)} max={fullSpan.to.slice(0, 7)} onChange={(e) => setCustom({...custom, from: e.target.value})} />
                      <span className="note">to</span>
                      <input type="month" aria-label="To" value={custom.to} min={fullSpan.from.slice(0, 7)} max={fullSpan.to.slice(0, 7)} onChange={(e) => setCustom({...custom, to: e.target.value})} />
                    </div>
                  )}
                  <p className="note">{trip ? 'The video rides along on just this trip, flight by flight.' : 'The video, its counters and the stamps all cover just this period.'}</p>
                </div>
              )}
              {error && <p className="error">× {error}</p>}
            </li>

            {history && t && (
              <li className="review">
                <h2>Your travel, on record{allTime ? '' : ` — ${label}`}</h2>
                <div className="ledger">
                  {line('flights', fmt(t.flights))}
                  {line('miles', fmt(miles(t.km)))}
                  {line('countries', String(t.countries))}
                  {line('trips abroad', `${t.tripsAbroad} · ${t.daysAbroad} days`)}
                  {line('around the earth', `${(t.km / 40075).toFixed(1)}×`)}
                  {line('period', label)}
                </div>
                <p className="note">
                  {history.stats.inferred} flights were guessed from location jumps Google didn’t record; {history.stats.excluded} “flights” were
                  really drives, trains or GPS glitches.
                </p>
                <FlightList flights={history.flightLog} removed={removed} onChange={setRemoved} />
                <h3>Highlights</h3>
                <div className="checks">
                  {!trip && history.rtw.map((r, i) => (
                    <button key={i} className={`check gold ${rtwOn[i] ? 'on' : ''}`} onClick={() => setRtwOn(rtwOn.map((v, j) => (j === i ? !v : v)))}>
                      <span>[{rtwOn[i] ? 'x' : ' '}]</span> {r.title} — {r.subtitle}, {r.days} days
                    </button>
                  ))}
                  {!trip && history.spotlightCandidates.slice(0, 3).map((c) => (
                    <button key={c.cc} className={`check red ${spotCC === c.cc ? 'on' : ''}`} onClick={() => setSpotCC(spotCC === c.cc ? '' : c.cc)}>
                      <span>[{spotCC === c.cc ? 'x' : ' '}]</span> spotlight {c.name}, every trip in red ({c.trips.length})
                    </button>
                  ))}
                  <button className={`check ${counts ? 'on' : ''}`} onClick={() => setCounts(!counts)}>
                    <span>[{counts ? 'x' : ' '}]</span> show ×n on repeat visits
                  </button>
                  <button className={`check ${sound ? 'on' : ''}`} onClick={() => setSound(!sound)}>
                    <span>[{sound ? 'x' : ' '}]</span> sound: a whoosh for each flight, a chime for each new country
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
              <div className="caption">{props ? `fig. 1 — ${label}, ${Math.round(duration / FPS)} seconds` : 'fig. 1 — preview'}</div>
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
                <a className="stamp-button wide" href={render.url} download={fileName}>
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
