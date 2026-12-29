// Keeps the map cheap to draw: every frame re-projects every point, and most of them land on the same pixel.
type Pt = [number, number];

/** Zoomed out past this scale a pixel covers 0.11° or more, so the light coastlines look the same as the full ones */
export const LIGHT_MAX_SCALE = 500;
const LIGHT_STEP = 0.06; // degrees: about half a pixel
const MIN_RING = 12; // small islands keep every point, so none vanish or turn inside out

const thin = (pts: Pt[], step: number): Pt[] => {
  const out = [pts[0]];
  let [lon, lat] = pts[0];
  for (let i = 1; i < pts.length - 1; i++) {
    const [x, y] = pts[i];
    if (Math.hypot((x - lon) * Math.cos((y * Math.PI) / 180), y - lat) < step) continue;
    out.push(pts[i]);
    [lon, lat] = pts[i];
  }
  out.push(pts[pts.length - 1]);
  return out;
};
const thinRing = (ring: Pt[]) => {
  const light = thin(ring, LIGHT_STEP);
  return light.length < MIN_RING ? ring : light;
};
export const lightPolygons = (g: {coordinates: Pt[][][]}) => ({type: 'MultiPolygon', coordinates: g.coordinates.map((poly) => poly.map(thinRing))}) as any;
export const lightLines = (g: {coordinates: Pt[][]}) => ({type: 'MultiLineString', coordinates: g.coordinates.map((line) => thin(line, LIGHT_STEP))}) as any;

// Ground trails snap to a grid finer than a pixel even when zoomed in (~3 km), and each stretch is drawn once however
// often it was traveled. groupOf: trails in different styles are kept apart.
const GRID = 0.025;
const snap = (v: number) => Math.round(v / GRID);
export const mergeTrails = <T extends {pts: Pt[]}>(tracks: T[], groupOf: (t: T) => string): T[] => {
  const drawn = new Map<string, Set<string>>();
  const out: T[] = [];
  for (const t of tracks) {
    const group = groupOf(t);
    if (!drawn.has(group)) drawn.set(group, new Set());
    const seen = drawn.get(group)!;
    let run: Pt[] = [];
    const flush = () => {
      if (run.length > 1) out.push({...t, pts: run});
      run = [];
    };
    let prev = '';
    let prevPt: Pt | null = null;
    let moved = false;
    for (const [lon, lat] of t.pts) {
      const [x, y] = [snap(lon), snap(lat)];
      const key = `${x},${y}`;
      if (key === prev) continue;
      const pt: Pt = [x * GRID, y * GRID];
      if (prevPt) {
        moved = true;
        const edge = prev < key ? `${prev}|${key}` : `${key}|${prev}`;
        if (seen.has(edge)) flush();
        else {
          seen.add(edge);
          seen.add(prev).add(key);
          if (!run.length) run.push(prevPt);
          run.push(pt);
        }
      }
      prev = key;
      prevPt = pt;
    }
    flush();
    // Never left its cell: still a dot, unless a trail already passes through
    if (!moved && prevPt && !seen.has(prev)) {
      seen.add(prev);
      out.push({...t, pts: [prevPt, prevPt]});
    }
  }
  return out;
};
