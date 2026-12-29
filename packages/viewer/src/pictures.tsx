// How the screens of a flow are coming along: drawn from the code a few at a time, or, where the app can be run and they
// asked for it, pictured from a private copy of it with made-up data.
import { createContext, useContext, useState } from 'react';
import { api } from './api';
import type { PageAgent, Pictures } from './types';

/** Asks for real screens in place of a drawing, where that can be done (null where it can't). */
export const RealScreensContext = createContext<(() => Promise<unknown>) | null>(null);

/** The screens whose picture or drawing is on its way. */
export const waitingFor = (p: Pictures | null): readonly string[] => (p?.state === 'working' ? p.waiting : []);

export function PicturesBar({ mapId, pictures, agent }: { mapId: string; pictures: Pictures | null; agent: PageAgent }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!pictures || pictures.state === 'available') return null;
  const act = (run: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    run().then(() => setBusy(false), (e: Error) => { setBusy(false); setError(e.message); });
  };
  if (pictures.state === 'working') {
    const left = pictures.waiting.length;
    return (
      <div className="pictures-bar going" role="status">
        <i className="building-dot" aria-hidden="true" />
        <span>{pictures.text || 'Drawing the screens'}{left > 0 && <span className="muted"> · {left} {left === 1 ? 'screen' : 'screens'} to go</span>}</span>
      </div>
    );
  }
  if (pictures.state === 'failed') {
    return (
      <div className="pictures-bar" role="status">
        <p>{!pictures.real ? 'Not every screen could be drawn.' : 'The app’s real screens couldn’t be shown.'}</p>
        <p className="muted small pictures-why">{pictures.text}</p>
        <div className="pictures-row"><button className="suggest-btn" disabled={busy} onClick={() => act(() => api.pictures(mapId, { real: !!pictures.real }))}>Try again</button><button className="link-btn small" disabled={busy} onClick={() => act(() => api.pictures(mapId, { dismiss: true }))}>Dismiss</button></div>
        {error && <div className="warn small">{error}</div>}
      </div>
    );
  }
  return (
    <div className="pictures-bar ask" role="region" aria-label="Draw the screens">
      <p className="pictures-what">Some of these screens aren’t drawn yet</p>
      <p className="muted small">{agent.name} draws them from the code. The app doesn’t have to run.</p>
      <div className="pictures-row"><button className="suggest-btn" disabled={busy} onClick={() => act(() => api.pictures(mapId, { real: false }))}>Draw them</button></div>
      {error && <div className="warn small">{error}</div>}
    </div>
  );
}

/** Under a drawing: the real screen instead, where the app can be run. */
export function RealScreenLink() {
  const ask = useContext(RealScreensContext);
  const [said, setSaid] = useState<string | null>(null);
  if (!ask) return null;
  return <> · <button className="linklike" title="illuminate runs a private copy of the app with made-up data and takes pictures of its screens" onClick={() => void ask().then(() => setSaid(null), (e: Error) => setSaid(e.message))}>Run the app for its real screens</button>{said && <span className="warn"> {said}</span>}</>;
}
