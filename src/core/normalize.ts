// Normalizes the three Google location-history export formats into one shape:
//   • Android on-device export: {semanticSegments: [...]} with "lat°, lng°" strings
//   • iPhone export: a top-level array with "geo:lat,lng" strings and lowercase activity types
//   • Older Takeout "Semantic Location History": {timelineObjects: [...]} with E7 integer coordinates
export type LatLng = [number, number];
export type Seg = {
  start: number; // epoch ms
  end: number;
  visit?: {ll: LatLng};
  activity?: {from: LatLng; to: LatLng; type: string; meters?: number};
  path?: {t: number; ll: LatLng}[];
  manual?: boolean; // typed in by the user: no GPS behind it
};

const parseLL = (s: unknown): LatLng | null => {
  if (typeof s !== 'string') return null;
  const m = s.replace(/^geo:/, '').replace(/°/g, '').split(',').map((x) => Number(x.trim()));
  return m.length === 2 && m.every(Number.isFinite) ? [m[0], m[1]] : null;
};
const e7 = (o: any): LatLng | null =>
  o && Number.isFinite(o.latitudeE7) && Number.isFinite(o.longitudeE7) ? [o.latitudeE7 / 1e7, o.longitudeE7 / 1e7] : null;
const ms = (s: unknown) => (typeof s === 'string' || typeof s === 'number' ? Date.parse(String(s)) : NaN);
const TYPE_ALIASES: Record<string, string> = {flying: 'FLYING', in_passenger_vehicle: 'IN_PASSENGER_VEHICLE'};
const normType = (t: unknown) => {
  const s = String(t ?? '').trim();
  return TYPE_ALIASES[s.toLowerCase()] ?? s.toUpperCase();
};

// Android on-device export
const fromSemanticSegments = (list: any[]): Seg[] =>
  list.flatMap((s): Seg[] => {
    const start = ms(s.startTime);
    const end = ms(s.endTime);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return [];
    const out: Seg = {start, end};
    const v = parseLL(s.visit?.topCandidate?.placeLocation?.latLng);
    if (v) out.visit = {ll: v};
    const a = s.activity;
    const from = parseLL(a?.start?.latLng);
    const to = parseLL(a?.end?.latLng);
    if (from && to) out.activity = {from, to, type: normType(a.topCandidate?.type), meters: a.distanceMeters};
    if (Array.isArray(s.timelinePath))
      out.path = s.timelinePath.flatMap((p: any) => {
        const ll = parseLL(p.point);
        const t = ms(p.time);
        return ll && Number.isFinite(t) ? [{t, ll}] : [];
      });
    return [out];
  });

// iPhone export: times on the segment, path points as minute offsets from its start
const fromIosArray = (list: any[]): Seg[] =>
  list.flatMap((s): Seg[] => {
    const start = ms(s.startTime);
    const end = ms(s.endTime);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return [];
    const out: Seg = {start, end};
    const v = parseLL(s.visit?.topCandidate?.placeLocation);
    if (v) out.visit = {ll: v};
    const from = parseLL(s.activity?.start);
    const to = parseLL(s.activity?.end);
    if (from && to) out.activity = {from, to, type: normType(s.activity.topCandidate?.type), meters: Number(s.activity.distanceMeters) || undefined};
    if (Array.isArray(s.timelinePath))
      out.path = s.timelinePath.flatMap((p: any) => {
        const ll = parseLL(p.point);
        return ll ? [{t: start + Number(p.durationMinutesOffsetFromStartTime ?? 0) * 60_000, ll}] : [];
      });
    return [out];
  });

// Older Takeout monthly files
const fromTimelineObjects = (list: any[]): Seg[] =>
  list.flatMap((o): Seg[] => {
    if (o.placeVisit) {
      const v = o.placeVisit;
      const ll = e7(v.location) ?? e7(v.centerLatE7 != null ? {latitudeE7: v.centerLatE7, longitudeE7: v.centerLngE7} : null);
      const start = ms(v.duration?.startTimestamp ?? v.duration?.startTimestampMs);
      const end = ms(v.duration?.endTimestamp ?? v.duration?.endTimestampMs);
      return ll && Number.isFinite(start) && Number.isFinite(end) ? [{start, end, visit: {ll}}] : [];
    }
    if (o.activitySegment) {
      const a = o.activitySegment;
      const from = e7(a.startLocation);
      const to = e7(a.endLocation);
      const start = ms(a.duration?.startTimestamp ?? a.duration?.startTimestampMs);
      const end = ms(a.duration?.endTimestamp ?? a.duration?.endTimestampMs);
      if (!from || !to || !Number.isFinite(start) || !Number.isFinite(end)) return [];
      const path = (a.simplifiedRawPath?.points ?? a.waypointPath?.waypoints ?? []).flatMap((p: any) => {
        const ll = e7(p.latE7 != null ? {latitudeE7: p.latE7, longitudeE7: p.lngE7} : p);
        const t = ms(p.timestamp ?? p.timestampMs);
        return ll ? [{t: Number.isFinite(t) ? t : start, ll}] : [];
      });
      return [{start, end, activity: {from, to, type: normType(a.activityType), meters: a.distance}, path}];
    }
    return [];
  });

/** Any supported export → segments. Throws with a readable message if it's not a format we know. */
export const normalizeTimeline = (json: any): Seg[] => {
  if (Array.isArray(json?.semanticSegments)) return fromSemanticSegments(json.semanticSegments);
  if (Array.isArray(json?.timelineObjects)) return fromTimelineObjects(json.timelineObjects);
  if (Array.isArray(json) && json.some((s) => s && (s.visit || s.activity || s.timelinePath))) return fromIosArray(json);
  throw new Error(
    "This doesn't look like a Google Maps Timeline export. Expected Timeline.json from the Maps app (Settings → Location & privacy → Export Timeline data), or a Takeout Semantic Location History file.",
  );
};
