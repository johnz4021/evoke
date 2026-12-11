// The agent can't go on until the person allows something (a command, an edit), which it asks in its terminal. The map
// asks too, over the canvas so it shows whether or not the conversation is open. The first answer wins, here or there;
// an agent that holds its own prompt back for the map (`handTo`) can be told to ask there instead.
import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { askingText } from './asking-text';
import type { Asking } from './types';

export function PermissionBar({ mapId, ask, more, agent }: { mapId: string; ask: Asking; more: number; agent: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One prompt can take another's place just as they click, so each one's buttons wait a moment before they work.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setReady(true), 600);
    return () => clearTimeout(t);
  }, []);
  // Allow works once all of it has been in view: a long command's end may be the part that matters.
  const detail = useRef<HTMLPreElement>(null);
  const [read, setRead] = useState(!ask.detail);
  const look = () => {
    const d = detail.current;
    if (d && d.scrollHeight - d.scrollTop - d.clientHeight < 4) setRead(true);
  };
  useEffect(() => {
    if (!detail.current) return;
    const ro = new ResizeObserver(look);
    ro.observe(detail.current);
    return () => ro.disconnect();
  }, []);
  // The tab says so too, for someone who went to do something else meanwhile.
  useEffect(() => {
    const before = document.title;
    document.title = `● ${agent} is waiting for you`;
    return () => { document.title = before; };
  }, [agent]);
  const answer = (allow: boolean | null) => {
    setBusy(true);
    setError(null);
    api.permission(mapId, ask.id, allow).catch((e: Error) => { setBusy(false); setError(e.message); });
  };
  return (
    <section className="permission-bar" role="alert">
      <p className="permission-what">{askingText(ask, agent)}</p>
      {ask.why && <p className="muted small">{ask.why}</p>}
      {ask.detail && (
        <pre className="diff" tabIndex={0} ref={detail} onScroll={look}>
          {/^(write|edit) /.test(ask.what)
            ? ask.detail.split('\n').map((l, i) => <span key={i} className={l.startsWith('+ ') ? 'add' : l.startsWith('- ') ? 'del' : undefined}>{l}{'\n'}</span>)
            : ask.detail}
        </pre>
      )}
      {ask.where && <p className="muted small permission-where">In {ask.where}</p>}
      {ask.scope && <p className="small">{ask.scope}</p>}
      {!ask.inTerminal && !read && <p className="muted small">Scroll to the end of it to allow.</p>}
      {!ask.inTerminal && (
        <div className="btns">
          <button className="btn primary" disabled={busy || !ready || !read} onClick={() => answer(true)}>Allow</button>
          <button className="btn" disabled={busy || !ready} onClick={() => answer(false)}>Deny</button>
          {ask.handTo && <button className="btn" disabled={busy || !ready} onClick={() => answer(null)}>Answer in {ask.handTo}</button>}
          <span className="muted small">{ask.handTo ? `Just this once. ${agent} waits for you here.` : 'Just this once. You can also answer in your terminal.'}</span>
        </div>
      )}
      {more > 0 && <p className="muted small">{more} more waiting after this.</p>}
      {error && <p className="warn small" role="alert">{error}</p>}
    </section>
  );
}
