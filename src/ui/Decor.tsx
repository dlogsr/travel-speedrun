import {geoGraticule10, geoInterpolate, geoOrthographic, geoPath} from 'd3-geo';
import {useEffect, useMemo, useState} from 'react';
import {feature} from 'topojson-client';
import type {Topology} from 'topojson-specification';
import landTopo from 'world-atlas/land-110m.json';

type LonLat = [number, number];
const land = feature(landTopo as unknown as Topology, (landTopo as any).objects.land);
const graticule = geoGraticule10();

// Shown before anyone uploads: a spread of long-haul routes
const C: Record<string, LonLat> = {
  LAX: [-118.4, 33.9], JFK: [-73.8, 40.6], LHR: [-0.45, 51.47], CDG: [2.55, 49.0], NRT: [140.4, 35.8], ICN: [126.4, 37.5],
  HKG: [113.9, 22.3], SIN: [104, 1.36], SYD: [151.2, -33.9], DEL: [77.1, 28.6], NBO: [36.9, -1.3], MEX: [-99.1, 19.4],
  GRU: [-46.5, -23.4], DXB: [55.4, 25.25], SFO: [-122.4, 37.6], BCN: [2.08, 41.3], CPT: [18.6, -33.97], YVR: [-123.2, 49.2],
};
export const DEMO_ROUTES: [LonLat, LonLat][] = [
  ['LAX', 'NRT'], ['SFO', 'HKG'], ['LAX', 'JFK'], ['JFK', 'LHR'], ['LHR', 'DEL'], ['DEL', 'NRT'], ['SFO', 'ICN'], ['HKG', 'SIN'],
  ['SIN', 'SYD'], ['SYD', 'LAX'], ['CDG', 'NBO'], ['LAX', 'MEX'], ['JFK', 'CDG'], ['LHR', 'DXB'], ['DXB', 'SIN'], ['BCN', 'GRU'],
  ['NBO', 'CPT'], ['YVR', 'NRT'],
].map(([a, b]) => [C[a], C[b]]);

/** A slowly spinning globe with glowing flight arcs (decorative). */
export const HeroGlobe: React.FC<{routes: [LonLat, LonLat][]; size: number; highlight?: number}> = ({routes, size, highlight = 4}) => {
  const [lon, setLon] = useState(-20);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      setLon((l) => l + ((now - last) / 1000) * 6); // 6°/s
      last = now;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  // Arcs are densified once; only the projection changes per frame
  const arcs = useMemo(
    () => routes.map(([a, b]) => Array.from({length: 41}, (_, k) => geoInterpolate(a, b)(k / 40))),
    [routes],
  );
  const projection = geoOrthographic().scale(size / 2 - 6).translate([size / 2, size / 2]).rotate([lon, -22]).clipAngle(90);
  const path = geoPath(projection);
  return (
    <svg className="hero-globe" viewBox={`0 0 ${size} ${size}`} aria-hidden>
      <defs>
        <radialGradient id="hg-ocean" cx="38%" cy="32%" r="75%">
          <stop offset="0%" stopColor="#1a2b52" />
          <stop offset="100%" stopColor="#0b1430" />
        </radialGradient>
        <filter id="hg-glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="3" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <path d={path({type: 'Sphere'}) ?? ''} fill="url(#hg-ocean)" />
      <path d={path(graticule) ?? ''} fill="none" stroke="rgba(255,255,255,0.06)" />
      <path d={path(land) ?? ''} fill="#2a3a5e" stroke="rgba(255,255,255,0.12)" strokeWidth={0.6} />
      <g filter="url(#hg-glow)" fill="none" strokeLinecap="round">
        {arcs.map((pts, i) => (
          <path
            key={i}
            d={path({type: 'LineString', coordinates: pts}) ?? ''}
            stroke={i % highlight === 0 ? '#ffd166' : '#ff7a45'}
            strokeWidth={i % 3 ? 1.4 : 2.4}
            opacity={i % 3 ? 0.7 : 1}
          />
        ))}
      </g>
    </svg>
  );
};

export type Stamp = {country: string; trips: number; years: string};
const INKS = ['#ff7a45', '#6cc4ff', '#5fd68a', '#c58bff', '#ffd166', '#ff5d73'];

/** Passport stamps for the most-visited countries */
export const Stamps: React.FC<{stamps: Stamp[]}> = ({stamps}) => (
  <div className="stamps">
    {stamps.map((s, i) => (
      <div
        key={s.country}
        className={`stamp ${i % 2 ? 'rect' : 'round'}`}
        style={{color: INKS[i % INKS.length], transform: `rotate(${((i * 37) % 24) - 12}deg)`}}
      >
        {/* Long names get smaller type rather than breaking mid-word */}
        <span className="stamp-country" style={{fontSize: s.country.length > 9 ? 8 : undefined}}>
          {s.country}
        </span>
        <b>×{s.trips}</b>
        <span>{s.years}</span>
      </div>
    ))}
  </div>
);
