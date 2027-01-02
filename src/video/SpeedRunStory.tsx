// Instagram Story cut (9:16): the 3D globe speed run, ending with the globe unwrapping into a flat, north-up
// world map taller than the frame is wide, which then pans left → right across the whole world.
import {geoGraticule10, geoNaturalEarth1, geoOrthographic, geoPath, GeoProjection} from 'd3-geo';
import {feature, mesh} from 'topojson-client';
import type {Topology} from 'topojson-specification';
import {Audio} from '@remotion/media';
import {AbsoluteFill, Easing, interpolate, Sequence, useCurrentFrame} from 'remotion';
import landTopo from 'world-atlas/land-50m.json';
import countriesTopo from 'world-atlas/countries-50m.json';
import {lonDelta} from './camera';
import {LIGHT_MAX_SCALE, lightLines, lightPolygons} from './detail';
import type {History} from '../core/extract';
import {FadeOut, TextBlock} from './components';
import {CityDots, clamp, EARTH_KM, Hud, Popups, ShowCountsContext, Tracks} from './SpeedRun';
import {CityBackdrop} from './SpeedRunBackdrop';
import {Highlights, makeTiming, Period, SR, Timing, TimingContext, useTiming} from './speedrunTiming';
import {fmt, HEIGHT, miles, WIDTH} from './constants';
import {COLORS, FONTS, SAFE} from './theme';

// Antarctica wraps the pole and tears while the globe unwraps; nothing travels there, so leave it off
const land = (() => {
  const all = feature(landTopo as unknown as Topology, (landTopo as any).objects.land) as any;
  const geom = all.features?.[0]?.geometry ?? all.geometry;
  const polygons = (geom.coordinates as number[][][][]).filter((poly) => poly[0].every(([, lat]) => lat > -60));
  return {type: 'MultiPolygon', coordinates: polygons} as any;
})();
const borders = mesh(countriesTopo as unknown as Topology, (countriesTopo as any).objects.countries, (a, b) => a !== b);
const lightLand = lightPolygons(land);
const lightBorders = lightLines(borders as any);
const graticule = geoGraticule10();

// ---- Globe → flat map ----
// Two steps: the globe turns to face the flat map's center, then the flat map grows out of it,
// rotating 90° and settling into place while the globe fades away.
const TURN_FRAMES = 18;
const MORPH_FRAMES = 50;
const TURN_R = 420;
const TURN_CY = 1050;
const ease = Easing.inOut(Easing.cubic);
const logLerp = (a: number, b: number, k: number) => Math.exp(Math.log(a) + (Math.log(b) - Math.log(a)) * k);

// The flat map: centered on 15°E (seam in the mid-Pacific), north up, filling the height between the
// end-card text and the stats bar. It's much wider than the frame, so it pans from its left edge to its right.
const FLAT_LON = 15;
const FLAT_TOP = SAFE.top + 290; // room for the totals above
const FLAT_BOTTOM = SAFE.bottom - 190; // stats bar below
const PAN_MARGIN = 40;
const flat = geoNaturalEarth1()
  .rotate([-FLAT_LON, 0])
  .fitExtent(
    [
      [0, FLAT_TOP],
      [100000, FLAT_BOTTOM], // effectively unbounded width: height decides the scale
    ],
    {type: 'MultiPoint', coordinates: [[FLAT_LON, 78], [FLAT_LON, -55]]},
  );
const FLAT_SCALE = flat.scale();
const [FLAT_TX, FLAT_TY] = flat.translate();
const MAP_LEFT = flat([FLAT_LON - 179.9, 0])![0];
const MAP_RIGHT = flat([FLAT_LON + 179.9, 0])![0];
// Pan offsets (added to the translate) that put the left edge, then the right edge, at the frame margin
const PAN_FROM = PAN_MARGIN - MAP_LEFT;
const PAN_TO = WIDTH - PAN_MARGIN - MAP_RIGHT;
// The longitude at the center of the frame when the pan starts: the globe turns to face it before unwrapping
const PAN_START_LON = flat.translate([FLAT_TX + PAN_FROM, FLAT_TY]).invert!([WIDTH / 2, FLAT_TY])![0];
flat.translate([FLAT_TX, FLAT_TY]);
// Horizontal offset of that longitude from the map center, per unit of scale
const START_DX = (WIDTH / 2 - (FLAT_TX + PAN_FROM)) / FLAT_SCALE;
const PAN_FRAMES = 130;
// How far the pan goes (0–1): all the way across, or, for a single trip that fits in the frame, until it's centered
const TRIP_MARGIN = 120;
const panEnd = ({trip, FLIGHTS}: Timing) => {
  if (!trip || !FLIGHTS.length) return 1;
  const xs = FLIGHTS.flatMap((x) => [flat(x.from)![0], flat(x.to)![0]]);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  if (x1 - x0 > WIDTH - 2 * TRIP_MARGIN) return 1;
  return Math.min(1, Math.max(0, (WIDTH / 2 - (x0 + x1) / 2 - PAN_FROM) / (PAN_TO - PAN_FROM)));
};
// The ending's timeline hangs off where the run ends, which depends on the variant
const storyTimes = (sweepEnd: number) => {
  const morphStart = sweepEnd;
  const panStart = morphStart + MORPH_FRAMES + 6;
  return {morphStart, panStart, outroStart: morphStart + 42, duration: panStart + PAN_FRAMES + 30};
};
/** Total length of the Story (frames) for a given run */
export const storyDuration = (timing: Timing) => storyTimes(timing.sweepEnd).duration;
const EXTENT: [[number, number], [number, number]] = [
  [-50, -50],
  [WIDTH + 50, HEIGHT + 50],
];

const globeAt = (frame: number, speedRunCamera: Timing['speedRunCamera'], morphStart: number) => {
  const cam = speedRunCamera(Math.min(frame, morphStart - 1));
  const s = ease(interpolate(frame, [morphStart, morphStart + TURN_FRAMES], [0, 1], clamp));
  return geoOrthographic()
    .rotate([-(cam.lon + lonDelta(cam.lon, PAN_START_LON) * s), -cam.lat * (1 - s), (cam.tilt ?? 0) * (1 - s)])
    .scale(logLerp(cam.r, TURN_R, s))
    .translate([WIDTH / 2, cam.cy + (TURN_CY - cam.cy) * s])
    .clipAngle(90)
    .clipExtent(EXTENT);
};

// u: unwrap progress (keeps PAN_START_LON at the frame center as it grows); pan: 0 → 1 across the map
const flatAt = (u: number, pan: number) => {
  const scale = logLerp(TURN_R, FLAT_SCALE, u);
  return geoNaturalEarth1()
    .rotate([-FLAT_LON, 0])
    .scale(scale)
    .translate([WIDTH / 2 - START_DX * scale + (PAN_TO - PAN_FROM) * pan, TURN_CY + (FLAT_TY - TURN_CY) * u])
    .clipExtent(EXTENT);
};

// cities: the no-highlights cut — every city named on the map in one style, multi-visit cities in gold
const Layer: React.FC<{
  frame: number;
  projection: GeoProjection;
  opacity: number;
  labels: boolean;
  graticule?: boolean;
  cities?: boolean;
  mapNames?: boolean;
}> = ({
  frame,
  projection,
  opacity,
  labels,
  graticule: showGraticule,
  cities = false,
  mapNames = cities,
}) => {
  if (opacity <= 0) return null;
  const path = geoPath(projection);
  const light = projection.scale() <= LIGHT_MAX_SCALE;
  return (
    <g opacity={opacity}>
      <path d={path({type: 'Sphere'}) ?? ''} fill="url(#ocean)" />
      {showGraticule && <path d={path(graticule) ?? ''} fill="none" stroke={COLORS.graticule} strokeWidth={1} />}
      <path d={path(light ? lightLand : land) ?? ''} fill={COLORS.land} stroke={COLORS.coast} strokeWidth={1} />
      <path d={path(light ? lightBorders : borders) ?? ''} fill="none" stroke={COLORS.border} strokeWidth={0.8} />
      <Tracks frame={frame} path={path} />
      <CityDots frame={frame} path={path} multi={cities} />
      {labels && (
        <>
          <Popups frame={frame} path={path} grow fadePins names={mapNames} uniform={cities} />
        </>
      )}
    </g>
  );
};

const MorphMap: React.FC<{frame: number; cities: boolean; mapNames: boolean}> = ({frame, cities, mapNames}) => {
  const timing = useTiming();
  const {speedRunCamera, sweepEnd} = timing;
  const {morphStart, panStart} = storyTimes(sweepEnd);
  const u = ease(interpolate(frame, [morphStart + TURN_FRAMES, morphStart + MORPH_FRAMES], [0, 1], clamp));
  // The flat map takes over quickly so its rotation/zoom carries the motion
  const fade = interpolate(u, [0, 0.35], [0, 1], clamp);
  const pan = panEnd(timing) * ease(interpolate(frame, [panStart, panStart + PAN_FRAMES], [0, 1], clamp));
  return (
    <svg width={WIDTH} height={HEIGHT} style={{position: 'absolute', inset: 0}}>
      <defs>
        <radialGradient id="ocean" cx="40%" cy="35%" r="75%">
          <stop offset="0%" stopColor={COLORS.oceanLight} />
          <stop offset="100%" stopColor={COLORS.ocean} />
        </radialGradient>
        <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="6" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <Layer frame={frame} projection={globeAt(frame, speedRunCamera, morphStart)} opacity={1 - fade} labels={fade < 0.5} graticule cities={cities} mapNames={mapNames} />
      <Layer frame={frame} projection={flatAt(u, pan)} opacity={fade} labels={fade >= 0.5} cities={cities} mapNames={mapNames} />
    </svg>
  );
};

const Outro: React.FC = () => {
  const {history, label, trip} = useTiming();
  const t = history.totals;
  const laps = (t.km / EARTH_KM).toFixed(1);
  return (
    <AbsoluteFill>
      {/* Darken the top of the map so the totals read cleanly */}
      <AbsoluteFill
        style={{background: `linear-gradient(180deg, ${COLORS.bg}ee 0%, ${COLORS.bg}cc ${SAFE.top + 260}px, transparent ${SAFE.top + 420}px)`}}
      />
      <TextBlock
        kicker={trip ? `${trip.title.toUpperCase()} · ${label}` : `${label} · ${t.countries} ${t.countries === 1 ? 'COUNTRY' : 'COUNTRIES'}`}
        title={`${fmt(miles(t.km))} miles.`}
        titleSize={110}
        caption={`${trip ? `${trip.days} days, ` : ''}${fmt(t.flights)} ${t.flights === 1 ? 'flight' : 'flights'}, ${laps}× around the Earth.`}
      />
    </AbsoluteFill>
  );
};

export type TravelStoryProps = {history: History; highlights: Highlights; counts: boolean; period: Period; soundUrl: string | null};

// The 9:16 Story: tilted globe speed run, city names collecting in the background, each arrival labeled at its
// dot and flashed under the year with its flag; ends on a flat world map with the totals.
// counts: show "×n" on the map labels of repeat visits. soundUrl: the soundtrack from sound.ts, or null for a silent video
export const TravelStory: React.FC<TravelStoryProps> = ({history, highlights, counts, period, soundUrl}) => (
  <TimingContext.Provider value={makeTiming(history, highlights, period)}>
    <ShowCountsContext.Provider value={counts}>
      <StoryBody />
      {soundUrl && <Audio src={soundUrl} />}
    </ShowCountsContext.Provider>
  </TimingContext.Provider>
);

const StoryBody: React.FC = () => {
  const frame = useCurrentFrame();
  const timing = useTiming();
  const {morphStart, outroStart, duration} = storyTimes(timing.sweepEnd);
  const years = timing.lastYear - timing.firstYear + 1;
  const seconds = Math.round(duration / SR.fps / 5) * 5;
  // "16 years in 45 seconds" for long spans; "2026 in 30 seconds" or "MAR – AUG 2026 in 25 seconds" for short ones
  // and "Japan in 20 seconds" for one trip
  const span = timing.trip ? timing.trip.title : years >= 3 ? `${years} years` : timing.label;
  const kicker = timing.trip ? timing.label : years >= 3 ? 'EVERY TRIP, EVER' : 'EVERY TRIP';
  return (
    <AbsoluteFill style={{background: `radial-gradient(circle at 50% 45%, #16203d 0%, ${COLORS.bg} 70%)`, fontFamily: FONTS.sans}}>
      <AbsoluteFill style={{opacity: interpolate(frame, [morphStart, morphStart + 40], [1, 0.45], clamp)}}>
        <CityBackdrop frame={frame} />
      </AbsoluteFill>
      <MorphMap frame={frame} cities mapNames />
      <Hud frame={frame} cityFlash holdStats uniform flags countryToast={false} />

      <Sequence durationInFrames={SR.sweepStart + 30}>
        <FadeOut at={SR.sweepStart + 10}>
          <TextBlock kicker={kicker} title={`${span} in ${seconds} seconds`} titleSize={110} />
        </FadeOut>
      </Sequence>

      <Sequence from={outroStart} durationInFrames={duration - outroStart}>
        <Outro />
      </Sequence>
    </AbsoluteFill>
  );
};
