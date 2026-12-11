// Related maps catch up when the person goes to them. A proposal on one map that would change a related map (made from
// it, or it from that one) is recorded there (`meta.incoming`), and that map shows one bar saying so, with Bring them
// in: a question like any other, for which Claude draws them here as proposals. Nothing is spent until they ask, and
// nothing is drawn on a map they weren't looking at. The reply that proposed it says which maps it was passed on to.
import { useState } from 'react';
import { api, pageUrl } from './api';
import { asksInChat } from './asking';
import { bringInQuestion } from './bring-in';
import type { Answer, MapMeta, PageAgent } from './types';

/** Over the map: the changes proposed on related maps that are waiting here, to bring in or put away. */
export function IncomingBar({ mapId, meta, agent }: { mapId: string; meta: MapMeta | null; agent: PageAgent }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const incoming = meta?.incoming ?? [];
  if (!incoming.length) return null;
  const titles = [...new Set(incoming.map((c) => c.title))];
  const question = bringInQuestion(incoming);
  const act = (run: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    run().then(() => setBusy(false), (e: Error) => { setBusy(false); setError(e.message); });
  };
  return (
    <div className="incoming-bar" role="status">
      <div className="incoming-head">
        <span className="grow">
          {incoming.length === 1 ? 'A change' : `${incoming.length} changes`} proposed on{' '}
          {titles.length === 1 ? <a href={pageUrl(incoming[0]!.mapId)}>{titles[0]}</a> : `${titles.length} related maps`} would change this map.{' '}
          <button className="link-btn small" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? 'Hide' : 'What?'}</button>
        </span>
        {asksInChat(agent) ? (
          <span className="muted small">To bring {incoming.length === 1 ? 'it' : 'them'} in, ask in the {agent.name} chat: “{question}”</span>
        ) : (
          <button className="suggest-btn" disabled={busy} onClick={() => act(() => api.ask(mapId, question, {}))} title={`${agent.name} draws ${incoming.length === 1 ? 'it' : 'them'} here as proposals`}>
            Bring {incoming.length === 1 ? 'it' : 'them'} in<span className="muted"> · ~1 min</span>
          </button>
        )}
        <button className="link-btn small" disabled={busy} onClick={() => act(() => api.dismissIncoming(mapId))}>Dismiss</button>
      </div>
      {open && (
        <ul className="incoming-list">
          {incoming.map((c) => (
            <li key={c.id}>{titles.length > 1 && <><a href={pageUrl(c.mapId)}>{c.title}</a>: </>}{c.note} <span className="muted">(asked “{c.question.length > 80 ? `${c.question.slice(0, 80)}…` : c.question}”)</span></li>
          ))}
        </ul>
      )}
      {error && <div className="warn small">{error}</div>}
    </div>
  );
}

/** Under a reply: the related maps its proposal would change, which can bring it in when they're opened. */
export function ElsewhereLine({ answer }: { answer: Answer }) {
  if (!answer.elsewhere?.length) return null;
  return (
    <div className="reply-elsewhere">
      {answer.elsewhere.map((e) => (
        <p key={e.mapId}>Would change <a href={pageUrl(e.mapId)}>{e.title}</a> too: it can bring this in when you open it.</p>
      ))}
    </div>
  );
}
