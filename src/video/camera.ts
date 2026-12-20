import {Easing, interpolate} from 'remotion';

export type Camera = {lon: number; lat: number; r: number; cy: number; tilt?: number}; // tilt: roll in degrees

const ease = Easing.inOut(Easing.cubic);

// Shortest-way longitude delta so the globe never spins the long way round
export const lonDelta = (a: number, b: number) => ((((b - a) % 360) + 540) % 360) - 180;

export const lerpCamera = (a: Camera, b: Camera, t: number): Camera => {
  const e = ease(Math.min(Math.max(t, 0), 1));
  return {
    lon: a.lon + lonDelta(a.lon, b.lon) * e,
    lat: interpolate(e, [0, 1], [a.lat, b.lat]),
    r: Math.exp(interpolate(e, [0, 1], [Math.log(a.r), Math.log(b.r)])),
    cy: interpolate(e, [0, 1], [a.cy, b.cy]),
  };
};
