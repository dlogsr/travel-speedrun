import {useEffect, useRef, useState} from 'react';
import {cuesFor} from '../video/soundCues';
import type {SoundRequest} from '../video/soundWorker';
import type {Timing} from '../video/speedrunTiming';

/** A link to the soundtrack for this timing (null while it's being made, or when off), and a promise of it for exports */
export const useSoundtrack = (timing: Timing | null, frames: number, on: boolean) => {
  const [url, setUrl] = useState<string | null>(null);
  const ready = useRef<Promise<string | null>>(Promise.resolve(null));
  useEffect(() => {
    setUrl(null);
    ready.current = Promise.resolve(null);
    if (!on || !timing) return;
    const worker = new Worker(new URL('../video/soundWorker.ts', import.meta.url), {type: 'module'});
    let made: string | null = null;
    ready.current = new Promise((resolve, reject) => {
      worker.onmessage = (e: MessageEvent<Blob>) => {
        made = URL.createObjectURL(e.data);
        setUrl(made);
        resolve(made);
        worker.terminate();
      };
      worker.onerror = () => reject(new Error("Couldn't make the sound. Turn it off to make a silent video."));
    });
    ready.current.catch(() => {}); // only matters to an export, which waits on it itself
    worker.postMessage({cues: cuesFor(timing), frames} satisfies SoundRequest);
    return () => {
      worker.terminate();
      if (made) URL.revokeObjectURL(made);
    };
  }, [timing, frames, on]);
  return {url, ready};
};
