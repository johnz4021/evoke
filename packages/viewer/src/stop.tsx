// Stopping illuminate from the page, and what a tab shows once it has stopped (by the button, Ctrl+C, or on its own).
import { useEffect, useState } from 'react';
import { api } from './api';

// Stopping ends illuminate for every tab, so the button asks first. The question
// goes away by itself if it isn't answered, or on Escape.
const ASK_FOR_MS = 8000;

export function StopButton({ busy, agentName = 'Claude', onStopped, onError }: { busy: boolean; agentName?: string; onStopped: () => void; onError: (message: string) => void }) {
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    if (!asking) return;
    const timer = setTimeout(() => setAsking(false), ASK_FOR_MS);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setAsking(false); };
    window.addEventListener('keydown', onKey);
    return () => { clearTimeout(timer); window.removeEventListener('keydown', onKey); };
  }, [asking]);

  if (asking && !busy) {
    return (
      <span className="stop-ask" role="group" aria-label="Stop illuminate?">
        <span className="stop-ask-text">Stop illuminate? Your flows stay saved.</span>
        <button className="pill-btn stop-yes" autoFocus onClick={() => { setAsking(false); api.stop().then(onStopped, (e: Error) => onError(e.message)); }}>
          Stop
        </button>
        <button className="pill-btn" onClick={() => setAsking(false)}>Keep running</button>
      </span>
    );
  }

  return (
    <button
      className="pill-btn"
      disabled={busy}
      title={busy ? `${agentName} is still working` : 'Your flows stay saved.'}
      onClick={() => setAsking(true)}
    >
      Stop illuminate
    </button>
  );
}

export function Stopped() {
  return (
    <main className="home">
      <h1>illuminate has stopped</h1>
      <p className="muted lede">You can close this tab.</p>
      <p className="muted lede">
        Your flows are saved with the project. Open illuminate there again to carry on.
      </p>
    </main>
  );
}
