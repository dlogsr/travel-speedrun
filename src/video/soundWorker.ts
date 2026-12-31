// Makes the soundtrack off the main thread: it takes about half a second, and every change to the highlights needs a new one
import {renderSound, toWav, type Cue} from './sound';

export type SoundRequest = {cues: Cue[]; frames: number};

self.onmessage = (e: MessageEvent<SoundRequest>) => self.postMessage(toWav(renderSound(e.data.cues, e.data.frames)));
