import {createContext, useContext} from 'react';
import {geoInterpolate} from 'd3-geo';
import {AbsoluteFill, Audio, interpolate, Sequence, staticFile, useCurrentFrame} from 'remotion';
import {GOLD, SPOT_COLOR, SR, Timing, useTiming} from './speedrunTiming';
import {fmt, miles, WIDTH} from './constants';
import {COLORS, FONTS, SAFE} from './theme';

export const clamp = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;
export const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const EARTH_KM = 40075;

const GLOW_FRAMES = 24; // how long a new track stays bright
// Route styles: muted domestic background, orange abroad, and each highlighted trip in its own color
type Style = {group: string; color: string; trail: number; trailOpacity: number; fresh: number; glow: boolean; head: number};
export const HOME: Style = {group: 'home', color: '#8a9bd0', trail: 1.2, trailOpacity: 0.3, fresh: 2.5, glow: false, head: 6};
const ABROAD: Style = {group: 'abroad', color: COLORS.accent, trail: 2.6, trailOpacity: 0.8, fresh: 5, glow: true, head: 9};
const HIGHLIGHT = {trail: 3.2, trailOpacity: 0.95, fresh: 6.5, glow: true, head: 12};
// Colors for the regular (non-highlighted) routes, dots and rings; a composition can swap them via context
export type Palette = {home: string; abroad: string};
export const PALETTES = {
  default: {home: HOME.color, abroad: ABROAD.color},
  green: {home: '#7fb59a', abroad: '#4ade80'},
} satisfies Record<string, Palette>;
export const PaletteContext = createContext<Palette>(PALETTES.default);
// Whether repeat visits show their "×n" count (labels still grow and turn gold either way)
export const ShowCountsContext = createContext(true);
const styleOf = (x: {abroad: boolean; win: number}, windows: Timing['WINDOW_FRAMES'], palette: Palette): Style => {
  const w = windows[x.win];
  if (w) return {...HIGHLIGHT, group: w.key, color: w.color};
  return x.abroad ? {...ABROAD, color: palette.abroad} : {...HOME, color: palette.home};
};
const MIN_AIR_OPACITY = 0.6;
// Later groups draw on top
const GROUPS = ['home', 'abroad', 'spot', 'rtw'];
const groupStyle = (g: string, palette: Palette) =>
  g === 'home'
    ? {...HOME, color: palette.home}
    : g === 'abroad'
      ? {...ABROAD, color: palette.abroad}
      : {...HIGHLIGHT, group: g, color: g === 'rtw' ? GOLD : SPOT_COLOR};

export const Tracks: React.FC<{frame: number; path: any}> = ({frame, path}) => {
  const {TRACKS, TRAILS, FLIGHTS, WINDOW_FRAMES, sweepEnd} = useTiming();
  const palette = useContext(PaletteContext);
  const styleOf_ = (x: {abroad: boolean; win: number}) => styleOf(x, WINDOW_FRAMES, palette);
  // Trails brighten once the run is over and the whole map is on show
  const lit = interpolate(frame, [sweepEnd, sweepEnd + 30], [0, 1], clamp);
  const oldGround = TRAILS.filter((t) => t.f < frame - GLOW_FRAMES);
  const freshGround = TRACKS.filter((t) => t.f >= frame - GLOW_FRAMES && t.f <= frame);
  const oldAir = FLIGHTS.filter((x) => x.f + x.fly < frame - GLOW_FRAMES);
  const freshAir = FLIGHTS.filter((x) => x.f <= frame && x.f + x.fly >= frame - GLOW_FRAMES).sort(
    (a, b) => GROUPS.indexOf(styleOf_(a).group) - GROUPS.indexOf(styleOf_(b).group),
  );

  return (
    <g>
      {GROUPS.map((g) => {
        const st = groupStyle(g, palette);
        const air = oldAir.filter((x) => styleOf_(x).group === g).map((x) => [x.from, x.to]);
        const ground = oldGround.filter((t) => styleOf_(t).group === g).map((t) => t.pts);
        const opacity = Math.min(1, st.trailOpacity + 0.25 * lit);
        // Flight arcs stay clearly visible forever, even the muted domestic ones
        const airOpacity = Math.min(1, Math.max(st.trailOpacity, MIN_AIR_OPACITY) + 0.25 * lit);
        return (
          <g key={g} filter={g !== 'home' && g !== 'abroad' ? 'url(#glow)' : undefined}>
            <path
              d={path({type: 'MultiLineString', coordinates: air}) ?? ''}
              fill="none"
              stroke={st.color}
              strokeWidth={Math.max(st.trail * 0.8, 1.4)}
              opacity={airOpacity}
            />
            <path
              opacity={opacity}
              d={path({type: 'MultiLineString', coordinates: ground}) ?? ''}
              fill="none"
              stroke={st.color}
              strokeWidth={st.trail}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          </g>
        );
      })}
      {freshGround.map((t, i) => {
        const st = styleOf_(t);
        return (
          <path
            key={`g${i}`}
            d={path({type: 'LineString', coordinates: t.pts}) ?? ''}
            fill="none"
            stroke={st.color}
            strokeWidth={st.fresh}
            strokeLinejoin="round"
            strokeLinecap="round"
            opacity={interpolate(frame - t.f, [0, GLOW_FRAMES], [1, st.trailOpacity], clamp)}
            filter={st.glow ? 'url(#glow)' : undefined}
          />
        );
      })}
      {freshAir.map((x, i) => {
        const st = styleOf_(x);
        const p = interpolate(frame - x.f, [0, x.fly], [0, 1], clamp);
        const interp = geoInterpolate(x.from, x.to);
        const n = 60;
        const pts = Array.from({length: n + 1}, (_, k) => interp((k / n) * p));
        const head = path.projection()(pts[n]);
        const age = frame - x.f - x.fly;
        return (
          <g key={`f${i}`} opacity={interpolate(age, [0, GLOW_FRAMES], [1, st.trailOpacity], clamp)}>
            <path
              d={path({type: 'LineString', coordinates: pts}) ?? ''}
              fill="none"
              stroke={st.color}
              strokeWidth={st.fresh}
              strokeLinecap="round"
              filter={st.glow ? 'url(#glow)' : undefined}
            />
            {p < 1 && head && path({type: 'Point', coordinates: pts[n]}) && (
              <circle
                cx={head[0]}
                cy={head[1]}
                r={st.head}
                fill={COLORS.text}
                stroke={st.color}
                strokeWidth={4}
              />
            )}
          </g>
        );
      })}
    </g>
  );
};

// A small permanent dot at every place reached: popup cities plus every flight's destination, ~50km apart at least
const dotKey = (ll: [number, number]) => `${Math.round(ll[0] * 2)},${Math.round(ll[1] * 2)}`;
const dotsCache = new WeakMap<Timing, {ll: [number, number]; f: number; abroad: boolean; visits: number[]}[]>();
const dotsFor = ({CITIES, FLIGHTS}: Timing) => {
  if (dotsCache.has(CITIES as any)) return dotsCache.get(CITIES as any)!;
  const byKey = new Map<string, {ll: [number, number]; f: number; abroad: boolean; visits: number[]}>();
  const out: {ll: [number, number]; f: number; abroad: boolean; visits: number[]}[] = [];
  const add = (ll: [number, number], f: number, abroad: boolean) => {
    const key = dotKey(ll);
    if (byKey.has(key)) return;
    const dot = {ll, f, abroad, visits: [] as number[]};
    byKey.set(key, dot);
    out.push(dot);
  };
  const arrivals = [
    ...CITIES.map((c) => ({ll: c.ll as [number, number], f: c.f, abroad: c.abroad})),
    ...FLIGHTS.flatMap((x) => [
      {ll: x.from, f: x.f, abroad: x.abroad},
      {ll: x.to, f: x.f + x.fly, abroad: x.abroad},
    ]),
  ].sort((a, b) => a.f - b.f);
  for (const a of arrivals) add(a.ll, a.f, a.abroad);
  // Frames at which each dot's city was (re)visited, for growing multi-visit dots
  for (const c of CITIES) byKey.get(dotKey(c.ll as [number, number]))?.visits.push(c.f);
  dotsCache.set(CITIES as any, out);
  return out;
};

// multi: cities visited more than once get a gold dot that grows with each visit
export const CityDots: React.FC<{frame: number; path: any; multi?: boolean}> = ({frame, path, multi = false}) => {
  const palette = useContext(PaletteContext);
  const timing = useTiming();
  const projection = path.projection();
  return (
    <g>
      {dotsFor(timing).filter((d) => d.f <= frame).map((d, i) => {
        if (!path({type: 'Point', coordinates: d.ll})) return null;
        const xy = projection(d.ll) as [number, number] | null;
        if (!xy) return null;
        const visits = multi ? d.visits.filter((f) => f <= frame) : [];
        const last = visits[visits.length - 1] ?? d.f;
        const pop = interpolate(frame - last, [0, 6], [2.2, 1], clamp);
        const repeat = visits.length > 1;
        const size = repeat ? 3.6 + 1.1 * Math.min(visits.length - 1, 7) : d.abroad ? 3.6 : 2.8;
        return (
          <circle
            key={i}
            cx={xy[0]}
            cy={xy[1]}
            r={size * pop}
            fill={repeat ? GOLD : d.abroad ? palette.abroad : palette.home}
            stroke={COLORS.ocean}
            strokeWidth={1.2}
          />
        );
      })}
    </g>
  );
};

// Flight miles tick up as each plane flies, not all at once on takeoff
export const flightKmAt = (frame: number, flights: Timing['FLIGHTS']) =>
  flights.reduce((a, x) => (x.f > frame ? a : a + x.km * Math.min(1, (frame - x.f) / x.fly)), 0);

// City names flash up on arrival: big and bright abroad, small and quiet at home
// quick (original look): short labels that also fade once ~a month of calendar time has passed.
// slow (uniform/cities look): every label gets its full time on screen and fades out gently — measured in
// screen time only, since in quiet years months pass in a few frames. Clutter is handled in Popups instead.
const POP = {
  quick: {frames: 42, fade: 10, days: [25, 45]},
  slow: {frames: 50, fade: 20}, // ~1s fully up, then a 0.7s fade
};
const popOpacity = (c: {f: number; t: number}, frame: number, dayAtFrame: Timing['dayAtFrame'], slow = false) =>
  slow
    ? interpolate(frame - c.f, [0, 3, POP.slow.frames - POP.slow.fade, POP.slow.frames], [0, 1, 1, 0], clamp)
    : interpolate(frame - c.f, [0, 3, POP.quick.frames - POP.quick.fade, POP.quick.frames], [0, 1, 1, 0], clamp) *
      interpolate(dayAtFrame(frame) - c.t, POP.quick.days, [1, 0], clamp);
// Home-country cities within commuting range: too routine to call out on the globe; they still collect in the background name list
const isQuiet = (c: {commute?: boolean}) => !!c.commute;
// In busy stretches, a label fades out early once this many newer cities have arrived
const MAX_NEWER = 8;
const PUSHED_FADE_FRAMES = 15;

// The newest arrival still on screen; a new city replaces the last one
const cityAt = (frame: number, {CITIES, dayAtFrame}: Timing, slow = false) => {
  let cur: Timing['CITIES'][number] | undefined;
  for (const c of CITIES)
    if (!isQuiet(c) && c.f <= frame && (!cur || c.f > cur.f) && popOpacity(c, frame, dayAtFrame, slow) > 0) cur = c;
  return cur;
};
// With grow on, each repeat visit flashes a little bigger and shows its count
const growth = (n: number) => Math.min(1 + 0.15 * (n - 1), 1.9);
type Box = [number, number, number, number]; // x0, y0, x1, y1
const overlaps = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
const UNIFORM_SIZE = 36;
export const Popups: React.FC<{
  frame: number;
  path: any;
  width?: number;
  grow?: boolean;
  fadePins?: boolean;
  names?: boolean;
  // uniform: every city in the same type and color (repeat visits still grow and get a gold ×n);
  // labels that would collide try the other sides of their dot instead of being dropped
  uniform?: boolean;
}> = ({frame, path, width = WIDTH, grow = false, fadePins = false, names = true, uniform = false}) => {
  const timing = useTiming();
  const palette = useContext(PaletteContext);
  const showCounts = useContext(ShowCountsContext);
  const {CITIES, SPOT_VISITS, dayAtFrame, sweepEnd} = timing;
  const projection = path.projection();
  const placed: [number, number][] = [];
  // Uniform labels steer clear of the month/year/banner block in the top-left
  const boxes: Box[] = uniform ? [[40, SAFE.top - 20, 780, SAFE.top + 400]] : [];
  const reserved = boxes.length;
  // Frame at which each label was pushed out by enough newer arrivals (uniform mode)
  const pushedAt = (c: (typeof CITIES)[number]) => {
    if (!uniform) return Infinity;
    const newer = CITIES.filter((d) => d.f > c.f && d.f <= frame).sort((a, b) => a.f - b.f);
    // A newer visit to the same city replaces this label straight away
    const again = newer.find((d) => d.name === c.name);
    return Math.min(again?.f ?? Infinity, newer.length >= MAX_NEWER ? newer[MAX_NEWER - 1].f : Infinity);
  };
  const opacityOf = (c: (typeof CITIES)[number]) =>
    popOpacity(c, frame, dayAtFrame, uniform) * interpolate(frame - pushedAt(c), [0, PUSHED_FADE_FRAMES], [1, 0], clamp);
  const active = CITIES.filter((c) => !(uniform && isQuiet(c)) && c.f <= frame && opacityOf(c) > 0).sort(
    uniform
      ? (a, b) => a.f - b.f // earlier labels keep their spot; newer ones find room around them
      : (a, b) => Number(b.abroad) - Number(a.abroad) || b.pop - a.pop, // bigger cities claim their spot first
  );
  // Pass 1: place every label. Text is scaled about its dot by k, so spot offsets and boxes scale with it.
  type Item = {c: (typeof active)[number]; xy: [number, number]; k: number; spot: {dx: number; dy: number; anchor: 'start' | 'end'}; dim: boolean};
  const items: Item[] = [];
  for (const c of active) {
    if (!path({type: 'Point', coordinates: c.ll})) continue; // far side of the globe
    const xy = projection(c.ll) as [number, number] | null;
    const k = grow ? growth(c.n) : 1;
    if (!xy) continue;
    if (!uniform && placed.some(([x, y]) => Math.hypot(x - xy[0], y - xy[1]) < 70 * k)) continue;
    placed.push(xy);
    const size = uniform ? UNIFORM_SIZE : c.abroad ? (c.pop >= 1_000_000 ? 44 : 34) : 26;
    const repeat = grow && c.n > 1 && showCounts;
    const label = `${c.name}${repeat ? ` ×${c.n}` : ''}`;
    const w = label.length * size * 0.56;
    // Uniform: right or left of the dot, on the dot's row first, then stepping a row down/up at a time
    const rows = uniform ? [0, 1, -1, 2, -2] : [0];
    const spots = rows.flatMap((row) =>
      (['start', 'end'] as const).map((anchor) => ({dx: anchor === 'start' ? 18 : -18, dy: -14 + row * (size + 6), anchor})),
    );
    const boxFor = (sp: (typeof spots)[number]): Box => {
      const x = xy[0] + sp.dx * k;
      const y1 = xy[1] + sp.dy * k;
      const x0 = sp.anchor === 'start' ? x : x - w * k;
      return [x0, y1 - size * k, x0 + w * k, y1];
    };
    const inFrame = (b: Box) => b[0] >= 10 && b[2] <= width - 10;
    let spot = uniform
      ? spots.find((sp) => inFrame(boxFor(sp)) && !boxes.some((b) => overlaps(b, boxFor(sp))))
      : xy[0] > width - 300 * k
        ? spots[1]
        : spots[0];
    if (!spot) {
      // Nowhere free: take the first spot that fits the frame and dim the older labels it covers
      const clearOfHud = (sp: (typeof spots)[number]) => !boxes.slice(0, reserved).some((r) => overlaps(r, boxFor(sp)));
      spot = spots.find((sp) => inFrame(boxFor(sp)) && clearOfHud(sp)) ?? spots.find((sp) => inFrame(boxFor(sp))) ?? spots[0];
      const b = boxFor(spot);
      boxes.forEach((o, i) => i >= reserved && overlaps(o, b) && (items[i - reserved].dim = true));
    }
    boxes.push(boxFor(spot));
    items.push({c, xy, k, spot, dim: false});
  }

  // Pass 2: draw, oldest first so the newest sits on top
  return (
    <g>
      {items.map(({c, xy, k, spot, dim}) => {
        const age = frame - c.f;
        const pop = interpolate(age, [0, 5, 9], [0.3, 1.15, 1], clamp);
        const opacity = opacityOf(c) * (dim ? 0.3 : 1);
        const ring = interpolate(age, [0, 22], [0, 1], clamp);
        const repeat = grow && c.n > 1;
        const countText = repeat && showCounts;
        const size = uniform ? UNIFORM_SIZE : c.abroad ? (c.pop >= 1_000_000 ? 44 : 34) : 26;
        const color = uniform ? (repeat ? GOLD : palette.abroad) : c.abroad ? palette.abroad : palette.home;
        return (
          <g key={`${c.name}${c.t}`} opacity={opacity}>
            {(uniform || c.abroad) && (
              <circle cx={xy[0]} cy={xy[1]} r={(10 + ring * 50) * k} fill="none" stroke={color} strokeWidth={4} opacity={1 - ring} />
            )}
            <circle cx={xy[0]} cy={xy[1]} r={(uniform || c.abroad ? 9 : 6) * k} fill={COLORS.text} stroke={color} strokeWidth={3} />
            {names && (
              <text
                x={xy[0] + spot.dx}
                y={xy[1] + spot.dy}
                textAnchor={spot.anchor}
                fill={COLORS.text}
                fontFamily={FONTS.sans}
                fontWeight={uniform ? 800 : c.abroad ? 900 : 700}
                fontSize={size}
                letterSpacing={-0.5}
                paintOrder="stroke"
                stroke={COLORS.ocean}
                strokeWidth={9}
                strokeLinejoin="round"
                transform={`translate(${xy[0]} ${xy[1]}) scale(${k * pop}) translate(${-xy[0]} ${-xy[1]})`}
              >
                {c.name}
                {countText && <tspan fill={color}> ×{c.n}</tspan>}
              </text>
            )}
          </g>
        );
      })}
    </g>
  );
};

// bold (0→1) grows the numbers and brightens the labels for the wrap-up
export const Stat: React.FC<{value: string; label: string; bold?: number}> = ({value, label, bold = 0}) => (
  <div style={{flex: 1, textAlign: 'center'}}>
    <div style={{fontSize: 50 + 6 * bold, fontWeight: 900, letterSpacing: -1.5, fontVariantNumeric: 'tabular-nums'}}>{value}</div>
    <div
      style={{
        fontSize: 20 + 2 * bold,
        fontWeight: bold > 0.5 ? 900 : 700,
        letterSpacing: 3,
        color: bold > 0.5 ? COLORS.text : COLORS.textMuted,
        marginTop: 4,
      }}
    >
      {label}
    </div>
  </div>
);

// cityFlash: each arriving city flashes in the subtitle line under the year instead of on the map.
// holdStats: the counter stays up through the wrap-up and turns bold.
// Country code → flag emoji (pairs of regional-indicator letters)
const flagOf = (cc?: string) => (cc ? String.fromCodePoint(...[...cc.toUpperCase()].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65)) : '');

// flag: show the country flag instead of the dot; count: repeat visits get a gold ×n
const CityLine: React.FC<{name: string; color: string; size: number; opacity: number; scale: number; flag?: string; count?: number}> = ({
  name,
  color,
  size,
  opacity,
  scale,
  flag,
  count = 1,
}) => (
  <div
    style={{
      display: 'flex',
      alignItems: 'center',
      gap: size * 0.35,
      marginTop: 10,
      fontWeight: 900,
      fontSize: size,
      letterSpacing: -0.5,
      lineHeight: 1.05,
      opacity,
      transform: `scale(${scale})`,
      transformOrigin: 'left center',
    }}
  >
    {flag ? (
      <span style={{fontSize: size * 0.9, lineHeight: 1, flex: 'none'}}>{flagOf(flag)}</span>
    ) : (
      <span style={{width: size * 0.32, height: size * 0.32, borderRadius: '50%', background: color, flex: 'none'}} />
    )}
    <span>
      {name}
      {count > 1 && <span style={{color: GOLD}}> ×{count}</span>}
    </span>
  </div>
);

// uniform: the "+ Country" toast uses the same sans type as everything else instead of the serif italic
// flags: the flashed city gets its country flag and a ×n on repeat visits
// countryToast: the "+ Country" line when a new country is reached
export const Hud: React.FC<{
  frame: number;
  cityFlash?: boolean;
  holdStats?: boolean;
  uniform?: boolean;
  flags?: boolean;
  countryToast?: boolean;
}> = ({frame, cityFlash = false, holdStats = false, uniform = false, flags = false, countryToast = true}) => {
  const timing = useTiming();
  const showCounts = useContext(ShowCountsContext);
  const {COUNTRIES, FLIGHTS, WINDOW_FRAMES, dateAtFrame, dayAtFrame, kmUpToFrame, sweepEnd, trip} = timing;
  const date = dateAtFrame(frame);
  const opacity = interpolate(frame, [SR.sweepStart + 15, SR.sweepStart + 30, sweepEnd, sweepEnd + 15], [0, 1, 1, 0], clamp);
  const statsOpacity = holdStats ? interpolate(frame, [SR.sweepStart + 15, SR.sweepStart + 30], [0, 1], clamp) : opacity;
  const bold = holdStats ? interpolate(frame, [sweepEnd, sweepEnd + 20], [0, 1], clamp) : 0;
  const city = cityFlash ? cityAt(frame, timing, uniform) : undefined;
  const cityOpacity = city ? popOpacity(city, frame, dayAtFrame, uniform) : 0;
  const cityPop = city ? interpolate(frame - city.f, [0, 5, 9], [0.85, 1.06, 1], clamp) : 1;
  const seen = COUNTRIES.filter((c) => c.f <= frame);
  const newest = seen[seen.length - 1];
  const toast = newest && seen.length > 1 ? interpolate(frame - newest.f, [0, 4, 26, 34], [0, 1, 1, 0], clamp) : 0;
  const flights = FLIGHTS.filter((x) => x.f <= frame).length;
  const shadow = '0 4px 30px rgba(0,0,0,0.6)';
  // The trip on screen right now (or just finished), preferring the one whose window we're inside
  const feature =
    WINDOW_FRAMES.find((w) => frame >= w.from && frame < w.to) ?? WINDOW_FRAMES.find((w) => frame >= w.from - 8 && frame < w.to + 20);
  const banner = feature
    ? interpolate(frame, [feature.from - 8, feature.from + 4, feature.to + 8, feature.to + 20], [0, 1, 1, 0], clamp) *
      interpolate(dayAtFrame(frame) - feature.endDay, [15, 35], [1, 0], clamp) *
      interpolate(feature.startDay - dayAtFrame(frame), [3, 20], [1, 0], clamp)
    : 0;

  return (
    <AbsoluteFill style={{color: COLORS.text, fontFamily: FONTS.sans}}>
      <div style={{position: 'absolute', top: SAFE.top, left: 72, right: 72, textShadow: shadow, opacity}}>
        <div style={{color: COLORS.accent, fontWeight: 700, fontSize: 36, letterSpacing: 8}}>
          {trip ? `${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}` : timing.singleYear ? date.getUTCFullYear() : MONTHS[date.getUTCMonth()]}
        </div>
        <div style={{fontWeight: 900, fontSize: timing.singleYear ? 150 : 200, lineHeight: 0.95, letterSpacing: -6, fontVariantNumeric: 'tabular-nums'}}>
          {trip
            ? `Day ${Math.min(trip.days, Math.floor(dayAtFrame(frame)) + 1)}`
            : timing.singleYear
              ? MONTH_NAMES[date.getUTCMonth()]
              : date.getUTCFullYear()}
        </div>
        {feature && (
          <div style={{marginTop: 14, opacity: banner, transform: `translateY(${(1 - banner) * 30}px)`}}>
            <div style={{color: feature.color, fontWeight: 900, fontSize: 64, letterSpacing: -1.5, lineHeight: 1}}>{feature.title}</div>
            {city ? (
              <CityLine
                name={city.name}
                color={city.abroad ? COLORS.accent : HOME.color}
                size={30}
                opacity={cityOpacity}
                scale={cityPop}
                flag={flags ? city.cc : undefined}
                count={flags && showCounts ? city.n : 1}
              />
            ) : (
              <div style={{fontWeight: 700, fontSize: 30, letterSpacing: 1, marginTop: 10, color: COLORS.text}}>{feature.subtitle}</div>
            )}
          </div>
        )}
        {!feature && city && (
          <CityLine
            name={city.name}
            color={city.abroad ? COLORS.accent : HOME.color}
            size={uniform ? 48 : city.abroad ? 52 : 40}
            opacity={cityOpacity}
            scale={cityPop}
            flag={flags ? city.cc : undefined}
            count={flags && showCounts ? city.n : 1}
          />
        )}
        <div
          style={{
            ...(uniform
              ? {fontFamily: FONTS.sans, fontWeight: 800, fontSize: 44, letterSpacing: -0.5}
              : {fontFamily: FONTS.serif, fontStyle: 'italic', fontSize: 54}),
            marginTop: 8,
            opacity: feature || !countryToast ? 0 : toast,
            transform: `translateX(${(1 - toast) * -30}px)`,
          }}
        >
          + {newest?.name}
        </div>
      </div>
      <div
        style={{
          position: 'absolute',
          top: SAFE.bottom - 170,
          left: 60 - 30 * bold,
          right: 60 - 30 * bold,
          display: 'flex',
          padding: '26px 6px',
          borderRadius: 28,
          background: `rgba(11,16,32,${0.72 + 0.2 * bold})`,
          border: `1px solid rgba(255,255,255,${0.08 + 0.12 * bold})`,
          opacity: statsOpacity,
        }}
      >
        <Stat value={fmt(miles(kmUpToFrame(frame)))} label="MILES" bold={bold} />
        <Stat value={fmt(miles(flightKmAt(frame, FLIGHTS)))} label="FLIGHT MILES" bold={bold} />
        <Stat value={fmt(flights)} label={flights === 1 ? 'FLIGHT' : 'FLIGHTS'} bold={bold} />
        <Stat value={String(seen.length)} label={seen.length === 1 ? 'COUNTRY' : 'COUNTRIES'} bold={bold} />
      </div>
    </AbsoluteFill>
  );
};
