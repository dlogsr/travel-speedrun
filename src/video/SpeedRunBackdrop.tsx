// Background word cloud for the Story: every city's name settles in quietly as you first arrive, sized by how
// often you've been there (and growing with each repeat visit). Laid out once, around the globe, so nothing moves.
import {interpolate} from 'remotion';
import {clamp} from './SpeedRun';
import {GOLD, Timing, useTiming} from './speedrunTiming';
import {HEIGHT, WIDTH} from './constants';
import {COLORS, FONTS, SAFE} from './theme';

const sizeFor = (visits: number) => 22 + 10 * Math.sqrt(visits - 1);
const MARGIN = 24;
const PAD = 10;
// Keep clear of the globe so names show around it rather than hiding behind it
const GLOBE = {x: WIDTH / 2, y: 1040, r: 470};

type Word = {name: string; total: number; x: number; y: number; firsts: number[]};

const boxOf = (name: string, size: number, cx: number, cy: number) => {
  const w = name.length * size * 0.58;
  const h = size * 1.1;
  return {x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2};
};
type Box = ReturnType<typeof boxOf>;
const overlaps = (a: Box, b: Box) => a.x0 < b.x1 + PAD && b.x0 < a.x1 + PAD && a.y0 < b.y1 + PAD && b.y0 < a.y1 + PAD;
const hitsGlobe = (b: Box) => {
  const nx = Math.max(b.x0, Math.min(GLOBE.x, b.x1));
  const ny = Math.max(b.y0, Math.min(GLOBE.y, b.y1));
  return Math.hypot(nx - GLOBE.x, ny - GLOBE.y) < GLOBE.r;
};
const inFrame = (b: Box) => b.x0 >= MARGIN && b.x1 <= WIDTH - MARGIN && b.y0 >= MARGIN && b.y1 <= HEIGHT - MARGIN;
// And clear of the HUD: the month/year/city block top-left, and the stats bar
const HUD: Box[] = [
  {x0: 40, y0: SAFE.top - 20, x1: 780, y1: SAFE.top + 340},
  {x0: 30, y0: SAFE.bottom - 190, x1: WIDTH - 30, y1: SAFE.bottom - 10},
];
const hitsHud = (b: Box) => HUD.some((h) => overlaps(h, b));
// Stable per-name pseudo-random number in [0, 1)
const hash = (s: string) => {
  let h = 2166136261;
  for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return ((h >>> 0) % 10000) / 10000;
};

const layoutCache = new WeakMap<object, Word[]>();
const layoutFor = ({CITIES}: Timing): Word[] => {
  if (layoutCache.has(CITIES)) return layoutCache.get(CITIES)!;
  const byName = new Map<string, Word>();
  for (const c of CITIES) {
    const w = byName.get(c.name) ?? {name: c.name, total: 0, x: 0, y: 0, firsts: []};
    w.total++;
    w.firsts.push(c.f);
    byName.set(c.name, w);
  }
  // Biggest names claim space first; each spirals out from its own spot on a ring around the globe
  const placed: Box[] = [];
  const words = [...byName.values()].sort((a, b) => b.total - a.total || a.firsts[0] - b.firsts[0]);
  for (const w of words) {
    const size = sizeFor(w.total);
    const a0 = hash(w.name) * Math.PI * 2;
    let spot: Box | undefined;
    for (let step = 0; step < 4000 && !spot; step++) {
      const a = a0 + step * 0.35;
      const r = GLOBE.r + 40 + step * 0.9;
      const cx = GLOBE.x + Math.cos(a) * r * 0.9;
      const cy = GLOBE.y + Math.sin(a) * r * 1.6; // the free space is mostly above and below the globe
      const b = boxOf(w.name, size, cx, cy);
      if (inFrame(b) && !hitsGlobe(b) && !hitsHud(b) && !placed.some((p) => overlaps(p, b))) spot = b;
    }
    if (!spot) continue; // no room left; it still flashes under the year
    placed.push(spot);
    w.x = (spot.x0 + spot.x1) / 2;
    w.y = (spot.y0 + spot.y1) / 2;
  }
  const out = words.filter((w) => w.x || w.y);
  layoutCache.set(CITIES, out);
  return out;
};

export const CityBackdrop: React.FC<{frame: number}> = ({frame}) => {
  const timing = useTiming();
  return (
    <svg width={WIDTH} height={HEIGHT} style={{position: 'absolute', inset: 0}}>
      {layoutFor(timing).map((w) => {
        const visits = w.firsts.filter((f) => f <= frame);
        if (!visits.length) return null;
        const last = visits[visits.length - 1];
        const since = frame - last;
        // Slow fade in, a little brighter on arrival, then settle back to a quiet tone
        const first = frame - visits[0];
        const opacity = interpolate(first, [0, 20], [0, 1], clamp) * interpolate(since, [0, 10, 60], [0.34, 0.3, 0.14], clamp);
        const size = sizeFor(visits.length) * interpolate(since, [0, 8, 20], [1.12, 1.04, 1], clamp);
        return (
          <text
            key={w.name}
            x={w.x}
            y={w.y}
            textAnchor="middle"
            dominantBaseline="central"
            fill={visits.length > 1 ? GOLD : COLORS.text}
            fontFamily={FONTS.sans}
            fontWeight={800}
            fontSize={size}
            letterSpacing={-0.5}
            opacity={opacity}
          >
            {w.name}
          </text>
        );
      })}
    </svg>
  );
};
