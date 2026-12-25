// The app's own screens on a journey's boxes. The map is shown first; the pictures follow, a box at a time, taken by
// illuminate from a private copy of the app with made-up data. It runs the project's code, so the page asks once for
// each project; "Use sketches" draws wireframes instead. Boxes still waiting show "Loading screen".
import { createContext, useContext, useState } from 'react';
import { api } from './api';
import type { PageAgent, Pictures } from './types';

/** Asks for real screens in place of a drawing, where that can be done (null where it can't). */
export const RealScreensContext = createContext<(() => Promise<unknown>) | null>(null);

/** The boxes whose picture is on its way. */
export const waitingFor = (p: Pictures | null): readonly string[] => (p?.state === 'working' ? p.waiting : []);

export function PicturesBar({ mapId, pictures, agent, design = false }: { mapId: string; pictures: Pictures | null; agent: PageAgent; /** On a design page, where the app then stays running to keep the screens up to date. */ design?: boolean }) {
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
        <span>{pictures.text || (design ? 'Drawing the screens' : 'Getting the app’s screens')}{left > 0 && <span className="muted"> · {left} {left === 1 ? 'screen' : 'screens'} to go</span>}</span>
      </div>
    );
  }
  if (pictures.state === 'failed') {
    return (
      <div className="pictures-bar" role="status">
        <p>{design && !pictures.real ? 'Not every screen could be drawn.' : 'The app’s real screens couldn’t be shown.'}</p>
        <p className="muted small pictures-why">{pictures.text}</p>
        <div className="pictures-row">{design && <button className="suggest-btn" disabled={busy} onClick={() => act(() => api.pictures(mapId, { real: !!pictures.real }))}>Try again</button>}<button className="link-btn small" disabled={busy} onClick={() => act(() => api.pictures(mapId, { dismiss: true }))}>Dismiss</button></div>
        {error && <div className="warn small">{error}</div>}
      </div>
    );
  }
  if (design) {
    return (
      <div className="pictures-bar ask" role="region" aria-label="Draw the screens">
        <p className="pictures-what">Some of these screens aren’t drawn yet</p>
        <p className="muted small">{agent.name} draws them from the code. The app doesn’t have to run.</p>
        <div className="pictures-row"><button className="suggest-btn" disabled={busy} onClick={() => act(() => api.pictures(mapId, { real: false }))}>Draw them</button></div>
        {error && <div className="warn small">{error}</div>}
      </div>
    );
  }
  return (
    <div className="pictures-bar ask" role="region" aria-label="Show the app’s real screens">
      <p className="pictures-what">Show your app’s real screens on this map?</p>
      <p className="muted small">illuminate runs this project’s code in a private copy on your computer, with made-up data and the network blocked, and takes a picture of each screen. Your project isn’t changed, and its <code>.env</code> files aren’t copied. It asks once for this project.</p>
      <div className="pictures-row">
        <button className="suggest-btn" disabled={busy} onClick={() => act(() => api.pictures(mapId, { real: true }))} title={`${agent.name} writes the made-up data; the screens are drawn by your app’s own code`}>Show real screens<span className="muted"> · 1–2 min</span></button>
        <button className="link-btn small" disabled={busy} onClick={() => act(() => api.pictures(mapId, { real: false }))}>Use sketches</button>
      </div>
      {error && <div className="warn small">{error}</div>}
    </div>
  );
}

/** In a wireframe's caption: the real screen instead, where the app can be run. */
export function RealScreenLink() {
  const ask = useContext(RealScreensContext);
  const [said, setSaid] = useState<string | null>(null);
  if (!ask) return null;
  return <> · <button className="linklike" title="illuminate runs a private copy of the app with made-up data and takes pictures of its screens" onClick={() => void ask().then(() => setSaid(null), (e: Error) => setSaid(e.message))}>Run the app for its real screens</button>{said && <span className="warn"> {said}</span>}</>;
}
