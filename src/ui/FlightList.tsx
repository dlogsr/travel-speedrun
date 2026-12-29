import {useState} from 'react';
import type {LoggedFlight} from '../core/extract';
import {fmt, miles} from '../video/constants';

const SOURCE: Record<LoggedFlight['source'], string> = {timeline: '', manual: 'typed in', inferred: 'guessed'};

// Every flight in the period with a checkbox: uncheck one that never happened and the video is rebuilt without it
export const FlightList: React.FC<{flights: LoggedFlight[]; removed: string[]; onChange: (ids: string[]) => void}> = ({flights, removed, onChange}) => {
  const guessed = flights.filter((f) => f.source === 'inferred');
  const [picked, setPicked] = useState<'guessed' | 'all'>('guessed');
  const show = guessed.length ? picked : 'all';
  const isOut = (f: LoggedFlight) => removed.includes(f.id);
  const outHere = flights.filter(isOut);
  const toggle = (f: LoggedFlight) => onChange(isOut(f) ? removed.filter((id) => id !== f.id) : [...removed, f.id]);
  if (!flights.length) return null;
  return (
    <details className="note flight-list">
      <summary>check the flights{outHere.length > 0 && ` (${outHere.length} taken out)`}</summary>
      <p>Uncheck any that never happened. Guessed ones are the most likely to be wrong.</p>
      <div className="row">
        {guessed.length > 0 && (
          <button className={`check ${show === 'guessed' ? 'on' : ''}`} aria-pressed={show === 'guessed'} onClick={() => setPicked('guessed')}>
            guessed ({guessed.length})
          </button>
        )}
        <button className={`check ${show === 'all' ? 'on' : ''}`} aria-pressed={show === 'all'} onClick={() => setPicked('all')}>
          all ({flights.length})
        </button>
        {outHere.length > 0 && (
          <button className="bracket" onClick={() => onChange(removed.filter((id) => !outHere.some((f) => f.id === id)))}>
            [ put them back ]
          </button>
        )}
      </div>
      <div className="flight-log">
        {(show === 'guessed' ? guessed : flights).map((f) => (
          <button key={f.id} role="checkbox" aria-checked={!isOut(f)} className={`check ${isOut(f) ? 'out' : 'on'}`} onClick={() => toggle(f)}>
            <span>[{isOut(f) ? ' ' : 'x'}]</span>
            <span>{f.date}</span>
            <span className="route">
              {f.from} → {f.to}
            </span>
            <span>{fmt(miles(f.km))} mi</span>
            <em>{SOURCE[f.source]}</em>
          </button>
        ))}
      </div>
    </details>
  );
};
