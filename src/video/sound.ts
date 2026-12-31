// The soundtrack, made from the same timing as the picture: a whoosh for each flight, a note for each city, a
// chime for each new country, and a chord as the globe opens into the map. All synthesized, so no audio files.
// Runs in soundWorker.ts, so it stays clear of React and Remotion; soundCues.ts decides what plays when.
import {FPS} from './constants';

export const SAMPLE_RATE = 48000;
const PER_FRAME = SAMPLE_RATE / FPS;
// D major pentatonic: any of these sound fine together, whatever order the trips come in
const SCALE = [0, 2, 4, 7, 9];
const note = (step: number) => 293.66 * 2 ** (Math.floor(step / 5) + SCALE[((step % 5) + 5) % 5] / 12);

export type Cue =
  | {kind: 'whoosh'; f: number; frames: number; gain: number; pan: number} // pan: -1 heading west, 1 heading east
  | {kind: 'city'; f: number; step: number; gain: number}
  | {kind: 'country'; f: number; step: number; gain: number}
  | {kind: 'ending'; f: number; gain: number};

type Stereo = [Float32Array, Float32Array];

// Filtered noise that swells and fades, brightening as the plane passes, and travels the way the flight goes
const whoosh = ([left, right]: Stereo, start: number, length: number, gain: number, pan: number) => {
  let seed = (start | 1) >>> 0;
  let low = 0;
  let band = 0;
  let [swell, cut, l, r] = [0, 0, 0, 0];
  for (let i = 0; i < length; i++) {
    // The shape changes slowly, so once every 32 samples is plenty
    if (i % 32 === 0) {
      const p = i / length;
      swell = Math.sin(Math.PI * p ** 0.7) ** 2;
      cut = 2 * Math.sin((Math.PI * (350 + 1100 * swell)) / SAMPLE_RATE);
      const side = 0.7 * pan * (2 * p - 1);
      l = Math.sqrt((1 - side) / 2);
      r = Math.sqrt((1 + side) / 2);
    }
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const noise = (seed >>> 0) / 2147483648 - 1;
    low += cut * band;
    band += cut * (noise - low - 0.8 * band);
    const at = start + i;
    if (at < 0 || at >= left.length) continue;
    const v = band * swell * gain;
    left[at] += v * l;
    right[at] += v * r;
  }
};

// A struck tone: partials that ring at multiples of the note and die away, the high ones first
type Partial = [ratio: number, level: number, decay: number];
const MARIMBA: Partial[] = [[1, 1, 0.22], [3.9, 0.22, 0.06]];
const BELL: Partial[] = [[1, 1, 0.9], [2, 0.45, 0.6], [3.01, 0.25, 0.35], [5.2, 0.1, 0.15]];
const strike = ([left, right]: Stereo, start: number, freq: number, gain: number, partials: Partial[]) => {
  const attack = 0.004 * SAMPLE_RATE;
  for (const [ratio, level, decay] of partials) {
    const w = (2 * Math.PI * freq * ratio) / SAMPLE_RATE;
    const end = Math.min(left.length, start + Math.ceil(decay * 7 * SAMPLE_RATE));
    // A decaying sine by turning and shrinking a point each sample: far cheaper than sin() and exp()
    const shrink = Math.exp(-1 / (decay * SAMPLE_RATE));
    const [turnX, turnY] = [Math.cos(w) * shrink, Math.sin(w) * shrink];
    let [x, y] = [level * gain, 0];
    for (let at = start; at < end; at++) {
      const i = at - start;
      const v = i < attack ? (y * i) / attack : y;
      left[at] += v;
      right[at] += v;
      [x, y] = [x * turnX - y * turnY, x * turnY + y * turnX];
    }
  }
};

const CEILING = 0.8;
const FADE = 0.5; // seconds, so nothing is cut off at the end

/** The whole soundtrack as left and right samples. frames: length of the video */
export const renderSound = (cues: Cue[], frames: number): Stereo => {
  const length = Math.round(frames * PER_FRAME);
  const out: Stereo = [new Float32Array(length), new Float32Array(length)];
  const at = (f: number) => Math.round(f * PER_FRAME);
  for (const c of cues) {
    if (c.kind === 'whoosh') whoosh(out, at(c.f), at(c.frames), c.gain, c.pan);
    else if (c.kind === 'city') strike(out, at(c.f), note(c.step), c.gain, MARIMBA);
    else if (c.kind === 'country') {
      strike(out, at(c.f), note(c.step), c.gain, BELL);
      strike(out, at(c.f + 3), note(c.step + 3), c.gain * 0.8, BELL);
    } else [-5, 0, 2, 3, 5].forEach((step, i) => strike(out, at(c.f + i * 3), note(step), c.gain, BELL));
  }
  // Turn the whole thing down if it would clip; never up, so a quiet trip stays quiet
  let peak = 0;
  for (const ch of out) for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(ch[i]));
  const scale = Math.min(1, CEILING / (peak || 1));
  const fade = FADE * SAMPLE_RATE;
  for (const ch of out) for (let i = 0; i < length; i++) ch[i] *= length - i < fade ? (scale * (length - i)) / fade : scale;
  return out;
};

/** 16-bit stereo WAV */
export const toWav = ([left, right]: Stereo): Blob => {
  const bytes = left.length * 4;
  const view = new DataView(new ArrayBuffer(44 + bytes));
  const text = (at: number, s: string) => [...s].forEach((ch, i) => view.setUint8(at + i, ch.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + bytes, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 2, true); // channels
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, bytes, true);
  for (let i = 0; i < left.length; i++) {
    view.setInt16(44 + i * 4, left[i] * 32767, true);
    view.setInt16(46 + i * 4, right[i] * 32767, true);
  }
  return new Blob([view.buffer], {type: 'audio/wav'});
};
