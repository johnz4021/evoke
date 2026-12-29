// Where work on a flow starts: an empty canvas that asks what they want to work on, with the flows there are under it.
// What they type can be a part of the app, a change to one, or something the app doesn't have; the agent finds out which.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, connect, pageUrl } from './api';
import { AttachButton, DropHere, Pictures } from './attach';
import { useAttach } from './use-attach';
import { asksInChat, DEFAULT_AGENT, updatedAgent } from './asking';
import { navigate } from './nav';
import { StopButton } from './stop';
import { flowsFrom, type FlowLink } from './ux-state';

export function Start({ onStopped }: { onStopped: () => void }) {
  const [text, setText] = useState('');
  const [flows, setFlows] = useState<FlowLink[] | null>(null);
  const [repo, setRepo] = useState('');
  const [agent, setAgent] = useState(DEFAULT_AGENT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const load = useCallback(() => {
    api.list().then((r) => { setRepo(r.repo); setFlows(flowsFrom(r)); setAgent((was) => updatedAgent(was, r.agent)); }, (e: Error) => setError(e.message));
  }, []);
  // Stay connected while this page is open: it keeps Evoke running, and hears when it stops.
  useEffect(() => connect((e) => { if (e.type === 'agent') setAgent(e.agent); else if (e.type === 'job' && e.job === 'make') load(); }, (on) => { if (on) load(); }, onStopped), [load, onStopped]);
  useEffect(() => { document.title = 'New flow · Evoke'; }, []);

  const attach = useAttach(!asksInChat(agent), setError);
  const start = () => {
    const what = text.trim();
    if (!what || busy) return;
    setBusy(true);
    attach.sendWith((images) => api.start(what, images)).then(({ id }) => navigate(pageUrl(id)), (e: Error) => { setError(e.message); setBusy(false); });
  };
  return (
    <div className="app ux">
      <header className="topbar">
        <a className="brand" href={pageUrl()}><i className="brand-mark" aria-hidden="true" />Evoke</a>
        <div className="topbar-flow"><strong className="ux-title">{repo}</strong></div>
        <StopButton busy={!!flows?.some((f) => f.making)} agentName={agent.name} onStopped={onStopped} onError={setError} />
      </header>
      <main className="ux-start">
        <div className="ux-start-in">
          <h1>What do you want to work on?</h1>
          {asksInChat(agent) ? (
            <p className="muted">Say it in the {agent.name} chat, and it opens here.{agent.whyChat && ` ${agent.whyChat}`}</p>
          ) : (
            <form onSubmit={(e) => { e.preventDefault(); start(); }}>
              <textarea
                ref={box} autoFocus rows={3} value={text} maxLength={4000} aria-label="What do you want to work on?"
                placeholder="A part of your app, something to change in it, or something it doesn’t have yet"
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); start(); } }}
              />
              <Pictures attach={attach} />
              <div className="ux-say-end"><AttachButton attach={attach} /><button className="btn primary" disabled={!text.trim() || busy}>{busy ? 'Starting…' : 'Start'}</button></div>
            </form>
          )}
          {error && <p className="warn small" role="alert">{error}</p>}
          {!!flows?.length && (
            <nav className="ux-start-flows" aria-label="Your flows">
              <h2>Your flows</h2>
              {flows.map((f) => <a key={f.id} href={pageUrl(f.id)}><strong>{f.title}</strong><span className="muted small">{f.making ? 'being drawn' : new Date(f.at!).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span></a>)}
            </nav>
          )}
        </div>
      </main>
      <DropHere attach={attach} />
    </div>
  );
}
