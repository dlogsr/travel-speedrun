// What the soundtrack plays when, from the same timing as the picture
import type {Cue} from './sound';
import {SR, type Timing} from './speedrunTiming';

// Every city has a note of its own, so coming back to one sounds familiar
const stepOf = (name: string) => [...name].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) % 9973, 7) % 8;
const CROWD = 12; // frames either side
/** Quieter the more there is going on, so a busy year doesn't turn into a roar */
const crowdGain = (f: number, all: {f: number}[]) => 1 / Math.sqrt(all.filter((x) => Math.abs(x.f - f) < CROWD).length);

export const cuesFor = ({FLIGHTS, CITIES, COUNTRIES, sweepEnd}: Timing): Cue[] => {
  const cities = CITIES.filter((c) => !c.commute); // the ones that get a label
  const countries = COUNTRIES.filter((c) => c.f > SR.sweepStart + 1); // where the video starts isn't an arrival
  return [
    ...FLIGHTS.map((x): Cue => {
      const east = ((((x.to[0] - x.from[0]) % 360) + 540) % 360) - 180;
      return {kind: 'whoosh', f: x.f, frames: x.fly + 6, gain: (x.abroad ? 0.5 : 0.22) * crowdGain(x.f, FLIGHTS), pan: Math.max(-1, Math.min(1, east / 60))};
    }),
    ...cities.map((c): Cue => ({kind: 'city', f: c.f, step: stepOf(c.name), gain: (c.abroad ? 0.2 : 0.09) * crowdGain(c.f, cities)})),
    // Each new country climbs the scale, starting over every two octaves
    ...countries.map((c, i): Cue => ({kind: 'country', f: c.f, step: 5 + (i % 10), gain: 0.2 * crowdGain(c.f, countries)})),
    {kind: 'ending', f: sweepEnd, gain: 0.16},
  ];
};
