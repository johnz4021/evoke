// The side panel is the conversation about this map: each question, Claude's reply (a few plain sentences; the map
// does the explaining), and under a reply whatever came with it (a fix to approve, the offer of a new map, boxes it added). Claude's
// progress shows at the end while it works, then the question box.
// (The walkthrough is a bubble on the map: tour.tsx. So is what a selected box is: bubble.tsx. The button that reopens a
// closed conversation: history.tsx.)
import { useEffect, useRef, useState, type Dispatch, type ReactNode } from 'react';
import { api, pageUrl } from './api';
import { workingOn } from './working';
import { asksInChat } from './asking';
import { AnswerCode, ItemCode, useDiffShown } from './code';
import { ScreenView, screenOf } from './screen';
import { Markdown } from './markdown';
import { MapRef, MapRefs } from './map-ref';
import { splitStep } from './step';
import { InsideCard, kindTag, short, shownAs } from './submap-view';
import { followTarget, latestBelow } from './follow';
import { loopCycle } from './layout';
import { layersOf, type Action, type FixState, type State } from './state';
import type { Answer, CheckReport, ClaimCheck, CodeMap, Now, PageAgent, Running, Said } from './types';

const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(' ');

/** A readable name for any id on the map. */
export function nameOf(map: CodeMap, id: string): string {
  const n = map.nodes.find((x) => x.id === id);
  if (n) return n.name;
  const e = map.edges.find((x) => x.id === id);
  if (e) return `${nameOf(map, e.from)} → ${nameOf(map, e.to)}`;
  const a = map.absences.find((x) => x.id === id);
  if (a) return a.claim;
  const area = map.areas.find((x) => x.id === id);
  return area?.label ?? id;
}

/** What a proposal means for the person reading it, by kind and by whether the code shows it done. */
const PROPOSAL_SAYS = {
  add: { pending: 'Proposed: this isn’t in the code yet.', done: 'This was proposed, and the code now has it.' },
  change: { pending: 'Proposed: this code would change.', done: 'This was proposed to change, and the code here has changed since.' },
  remove: { pending: 'Proposed: this code would be removed.', done: 'This was proposed for removal, and it’s no longer in the code.' },
} as const;

/** What a difference from the commit a map is compared with means for the person reading it. */
const CHANGE_SAYS = {
  added: 'New since',
  changed: 'Changed since',
  removed: 'Removed since',
} as const;

function checkOf(report: CheckReport | null, id: string): ClaimCheck | { status: 'confirmed' | 'unconfirmed'; reasons: string[]; evidence?: never; proposal?: never } | null {
  if (!report) return null;
  return report.nodes[id] ?? report.edges[id] ?? (report.absences[id] ? { status: report.absences[id]!.status, reasons: report.absences[id]!.reasons } : null);
}

function Card({ eyebrow, title, children, tone, className }: { eyebrow?: ReactNode; title?: ReactNode; children: ReactNode; tone?: 'ai' | 'ok' | 'dead' | 'focus'; className?: string }) {
  return (
    <section className={cls('card', tone && `card-${tone}`, className)}>
      {eyebrow && <div className="eyebrow">{eyebrow}</div>}
      {title && <h2 className="card-title">{title}</h2>}
      {children}
    </section>
  );
}

function Chips({ map, ids, onPick }: { map: CodeMap; ids: { id: string; status: string }[]; onPick: (id: string) => void }) {
  if (!ids.length) return null;
  return (
    <div className="chips">
      {ids.map(({ id, status }) => (
        <button key={id} className={cls('chip', status === 'proposed' ? 'chip-proposed' : status !== 'confirmed' && 'chip-unconfirmed')} onClick={() => onPick(id)} title={status === 'confirmed' ? 'Confirmed against the code' : status === 'proposed' ? 'Part of a proposal, not in the code' : "Couldn't confirm against the code"}>
          <span className={status === 'confirmed' ? 'tick' : status === 'proposed' ? 'pmark' : 'qmark'}>{status === 'confirmed' ? '✓' : status === 'proposed' ? '+' : '?'}</span>
          {nameOf(map, id)}
        </button>
      ))}
    </div>
  );
}

/** A time as Claude Code shows it: "12s", "1m 05s". */
export const duration = (ms: number): string => {
  const sec = Math.max(0, Math.round(ms / 1000));
  return sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, '0')}s`;
};

/** How long the job has been going, ticking each second (from when the server started it, so a reload keeps counting). */
function Elapsed({ since }: { since?: number }) {
  const [start] = useState(() => since ?? Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return <span className="elapsed">{duration(now - (since ?? start))}</span>;
}

/** Something running shows once it has run this long, so quick steps (reading, searching) never flicker past. */
const SHOW_AFTER_MS = 10_000;

/**
 * What the agent is on right now, from its own program's hooks: the latest thing it wrote between steps, and what has
 * been running for a while, each with how long. One place that updates, not a log.
 */
export function NowLine({ now }: { now: Now }) {
  const [t, setT] = useState(() => Date.now());
  useEffect(() => {
    const i = setInterval(() => setT(Date.now()), 1000);
    return () => clearInterval(i);
  }, []);
  const long = now.running.filter((r) => t - r.since >= SHOW_AFTER_MS);
  const helpers = long.filter((r) => r.kind === 'helper');
  const shown = [...long.filter((r) => r.kind !== 'helper'), ...(helpers.length > 1 ? [] : helpers)];
  if (!now.words && !long.length) return null;
  const what = (r: Running) => (r.code ? <code>{r.what.length > 90 ? `${r.what.slice(0, 90)}…` : r.what}</code> : r.what);
  return (
    <div className="now" aria-live="polite">
      {now.words && <p className="now-words">{now.words}</p>}
      {(shown.length > 0 || helpers.length > 1) && (
        <ul className="now-running">
          {shown.map((r, i) => (
            <li key={`${r.kind}-${r.since}-${i}`}>
              {r.kind === 'left' ? <>Left running: {what(r)}</> : r.kind === 'helper' ? <>Helper: {r.what || 'working on part of it'}</> : what(r)}
              <span className="elapsed"> · {duration(t - r.since)}</span>
            </li>
          ))}
          {helpers.length > 1 && <li>{helpers.length} helpers working<span className="elapsed"> · {duration(t - Math.min(...helpers.map((h) => h.since)))}</span></li>}
        </ul>
      )}
    </div>
  );
}

/** The files written so far in this turn, a few of them. */
function WrittenFiles({ files }: { files: string[] }) {
  const shown = files.slice(0, 6);
  return (
    <ul className="written-files" aria-label="Files changed so far">
      {shown.map((f) => <li key={f}><code>{f}</code></li>)}
      {files.length > shown.length && <li className="muted">and {files.length - shown.length} more</li>}
    </ul>
  );
}

/** What they said while the agent works, and whether it has heard it. */
function SaidSoFar({ said, agent }: { said: Said[]; agent: string }) {
  return (
    <ul className="said" aria-label="What you said meanwhile">
      {said.map((x, i) => <li key={i}><span className="said-text">{x.text}</span> <span className="muted small">{x.passed ? `${agent} has this` : `${agent} hears this next`}</span></li>)}
    </ul>
  );
}

/** Stops what the agent is doing for this map. What it already changed stays. */
function StopWork({ mapId, stopping, onError }: { mapId: string; stopping?: boolean; onError: (message: string) => void }) {
  return stopping ? null : <button className="btn small stop-work" title="What it already changed stays" onClick={() => void api.stopWork(mapId).catch((e: Error) => onError(e.message))}>Stop</button>;
}

/** Does again what ended early: a change carries on where it was. */
function TryAgain({ mapId, onError }: { mapId: string; onError: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <button className="btn small" disabled={busy} onClick={() => { setBusy(true); api.again(mapId).catch((e: Error) => onError(e.message)).finally(() => setBusy(false)); }}>
      {busy ? 'Starting…' : 'Try again'}
    </button>
  );
}

/** The agent has gone quiet, which is all that can be told from here when it hits a limit. */
function Quiet({ text, mapId, onError }: { text: string; mapId: string; onError: (message: string) => void }) {
  return <div className="quiet" role="status"><p>{text}</p><TryAgain mapId={mapId} onError={onError} /></div>;
}

function Progress({ lines, working }: { lines: string[]; working: boolean }) {
  const shown = lines.slice(-8);
  return (
    <ul className="progress">
      {shown.map((l, i) => (
        <li key={`${i}-${l}`} className={cls(working && i === shown.length - 1 && 'running')}>
          <span className="ic">{working && i === shown.length - 1 ? '…' : '✓'}</span>
          {l}
        </li>
      ))}
      {!shown.length && working && <li className="running"><span className="ic">…</span>Starting</li>}
    </ul>
  );
}

function FixCard({ fix, onApprove, onReject, onUndo, map }: { fix: FixState; map: CodeMap; onApprove: () => void; onReject: () => void; onUndo: () => void }) {
  const p = fix.proposal;
  const dirty = p.files.filter((f) => f.uncommitted);
  if (fix.status === 'applied') {
    return (
      <Card eyebrow="Fix applied · re-checked" tone="ok">
        <ul className="progress">
          <li><span className="ic">✓</span>Changed {p.files.length} {p.files.length === 1 ? 'file' : 'files'}: {p.files.map((f) => f.file).join(', ')}</li>
          {fix.edgeId && <li><span className="ic">✓</span>New confirmed connection: {nameOf(map, fix.edgeId)}</li>}
          {fix.closed.length > 0 && <li><span className="ic">✓</span>Closed: {fix.closed.length === 1 ? 'the missing connection' : `${fix.closed.length} missing connections`}</li>}
        </ul>
        {fix.undoable
          ? <div className="btns"><button className="btn" onClick={onUndo}>Undo this fix</button></div>
          : <p className="muted small">Undo ended when illuminate stopped. Use git to reverse it.</p>}
      </Card>
    );
  }
  if (fix.status === 'rejected' || fix.status === 'undone') {
    return <Card eyebrow={fix.status === 'undone' ? 'Fix undone' : 'Fix rejected'}><Markdown text={p.summary} className="muted" />{fix.status === 'undone' && <div className="btns"><button className="btn" onClick={onApprove}>Apply it again</button></div>}</Card>;
  }
  return (
    <Card eyebrow={`Proposed fix · ${p.files.length} ${p.files.length === 1 ? 'file' : 'files'} · nothing changed yet`} tone="ai">
      <Markdown text={p.summary} />
      {p.connects && <p className="muted small">The green dashed arrow is the connection it adds.</p>}
      <pre className="diff">{p.diff.split('\n').map((l, i) => <span key={i} className={l.startsWith('+ ') ? 'add' : l.startsWith('- ') ? 'del' : l.includes(' · ') ? 'file' : ''}>{l}{'\n'}</span>)}</pre>
      {dirty.length > 0 ? (
        <p className="warn small">⚠ {dirty.map((f) => f.file).join(', ')} {dirty.length === 1 ? 'has' : 'have'} uncommitted changes. They'll be kept; the fix applies on top.</p>
      ) : null}
      {fix.problems.length > 0 && <ul className="problems">{fix.problems.map((x) => <li key={x}>{x}</li>)}</ul>}
      <div className="btns">
        <button className="btn primary" disabled={fix.status === 'applying'} onClick={onApprove}>{fix.status === 'applying' ? 'Applying…' : 'Approve'}</button>
        <button className="btn" onClick={onReject}>Reject</button>
      </div>
      <p className="muted small">Won't apply if these files change first.</p>
    </Card>
  );
}

export type PanelProps = {
  state: State;
  dispatch: Dispatch<Action>;
  onFix: (fixId: string, action: 'approve' | 'reject' | 'undo') => void;
  onFocus: (id: string) => void;
  onOffer: (answerId: string, choice: 'map' | 'words') => void;
  /** Go inside a box whose inside is drawn (a reply about a box's inside offers it). */
  /** Go inside a box, or an area (`area`). */
  onInside: (box: string, area?: boolean) => void;
  /** The question box, at the bottom of the conversation. */
  composer: ReactNode;
};

export function Panel({ state: s, dispatch, onFix, onFocus, onOffer, onInside, composer }: PanelProps) {
  const map = s.map;
  const job = s.job;
  const onError = (message: string) => dispatch({ type: 'error', message });
  const scroller = useRef<HTMLDivElement>(null);
  // Following the newest turn (follow.ts): on until the person scrolls the conversation themselves.
  const follow = useRef(true);
  const [away, setAway] = useState(false);
  const newest = () => {
    const turns = scroller.current?.querySelectorAll<HTMLElement>(':scope > .turn');
    return turns?.length ? turns[turns.length - 1]! : null;
  };
  const toNewest = (smooth = false) => {
    const el = scroller.current;
    const turn = newest();
    if (!el || !turn) return;
    el.scrollTo({ top: followTarget(el.scrollTop, el.getBoundingClientRect().top, turn.getBoundingClientRect().top), behavior: smooth ? 'smooth' : 'auto' });
  };

  // A new question or reply (or the panel opening): show where the newest turn starts, and keep it there while its
  // code and every earlier reply's code load in, unless the person scrolls.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    follow.current = true;
    setAway(false);
    toNewest();
    const grown = new ResizeObserver(() => { if (follow.current) toNewest(); });
    for (const child of Array.from(el.children)) grown.observe(child);
    return () => grown.disconnect();
  }, [s.answers.length, !!job, !!map]);

  // The person scrolling takes over; the Latest button shows while the newest turn starts below the view.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const takeOver = () => { follow.current = false; };
    const onPointer = (e: PointerEvent) => { if (e.target === el) takeOver(); };
    const onScroll = () => {
      const turn = newest();
      setAway(!!turn && latestBelow(el.getBoundingClientRect().bottom, turn.getBoundingClientRect().top));
    };
    el.addEventListener('wheel', takeOver, { passive: true });
    el.addEventListener('touchmove', takeOver, { passive: true });
    el.addEventListener('keydown', takeOver);
    el.addEventListener('pointerdown', onPointer);
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('wheel', takeOver);
      el.removeEventListener('touchmove', takeOver);
      el.removeEventListener('keydown', takeOver);
      el.removeEventListener('pointerdown', onPointer);
      el.removeEventListener('scroll', onScroll);
    };
  }, [!!map]);

  if (s.phase === 'loading') return <aside className="panel"><div className="panel-scroll"><Card><p className="muted">Loading…</p></Card></div></aside>;
  if (s.phase === 'missing') return <aside className="panel"><div className="panel-scroll"><Card title="No map here"><p className="muted">This map isn't in this repo.</p></Card></div></aside>;
  if (!map) {
    return (
      <aside className="panel">
        <div className="panel-scroll">
          {job && (
            <Card eyebrow={<>{job.stopping ? workingOn(job, s.agent.name) : 'Making your map'} · <Elapsed since={job.startedAt} /></>} title={job.question} tone="ai">
              {job.quiet && <Quiet text={job.quiet} mapId={s.mapId} onError={onError} />}
              <Progress lines={job.progress} working />
              {job.now && <NowLine now={job.now} />}
              <StopWork mapId={s.mapId} stopping={job.stopping} onError={onError} />
            </Card>
          )}
          {s.phase === 'failed' && <Card title="The map couldn't be made" tone="dead"><p>{s.failure?.error ?? s.error}</p>{s.failure && <TryAgain mapId={s.mapId} onError={onError} />}</Card>}
          {s.error && s.failure && <p className="warn small" role="alert">{s.error}</p>}
        </div>
      </aside>
    );
  }

  const selected = [...s.selection.areas, ...s.selection.nodes, ...s.selection.edges, ...s.selection.absences];
  const layers = layersOf(s);
  const allHidden = layers.length > 0 && layers.every((l) => !l.visible);

  return (
    <aside className="panel" aria-label="Conversation about this map">
      <header className="panel-head">
        <h2 className="panel-title">Conversation</h2>
        {layers.length > 0 && (
          <button className="link-btn small" onClick={() => dispatch({ type: 'allLayers', visible: allHidden })}>{allHidden ? 'Show everything' : 'Show the original map'}</button>
        )}
        <button className="card-close" aria-label="Close the conversation" title="Close (Esc). It stays here to reopen." onClick={() => dispatch(s.tour !== null ? { type: 'peek', open: false } : { type: 'overview' })}>×</button>
      </header>

      <div className="panel-scroll" ref={scroller}>
        {s.error && <div className="banner banner-dead" role="alert">{s.error}<button className="link-btn" onClick={() => dispatch({ type: 'error', message: null })}>Dismiss</button></div>}

        {s.answers.map((a) => (
          <Turn key={a.id} answer={a} state={s} dispatch={dispatch} onFix={onFix} onFocus={onFocus} onOffer={onOffer} onInside={onInside} />
        ))}

        {job?.kind === 'ask' && (
          <article className="turn">
            {/* Making a change and updating the map come after the reply to this question, already above: no second question. */}
            {!job.building?.updating && !job.building?.acknowledged && <You question={job.question} />}
            <Card eyebrow={<>{workingOn(job, s.agent.name)} · <Elapsed since={job.startedAt} /></>} tone="ai" className={cls(job.building && 'building')}>
              {job.building && !job.building.updating && job.building.files.length > 0 && <WrittenFiles files={job.building.files} />}
              {job.quiet && <Quiet text={job.quiet} mapId={s.mapId} onError={onError} />}
              <Progress lines={job.progress} working />
              {job.now && <NowLine now={job.now} />}
              {job.said && <SaidSoFar said={job.said} agent={s.agent.name} />}
              <StopWork mapId={s.mapId} stopping={job.stopping} onError={onError} />
            </Card>
          </article>
        )}

        {/* A change that ended early says so under its own reply (ChangedCard). */}
        {!job && s.failure && !s.answers.some((a) => a.id === s.failure!.answerId) && (
          <article className="turn">
            <You question={s.failure.question} />
            <Card className="ended"><p>{s.failure.error}</p><TryAgain mapId={s.mapId} onError={onError} /></Card>
          </article>
        )}

        {!s.answers.length && !job && !s.failure && <p className="muted small thread-empty">Ask anything about this map. Click a box or arrow first to ask about it.</p>}
      </div>

      <footer className="panel-foot">
        {away && <button className="to-latest" onClick={() => { follow.current = true; toNewest(true); }}>↓ Latest</button>}
        {composer}
      </footer>
    </aside>
  );
}

/** On a loop arrow: where it goes back to, and the round trip it closes (lit on the map while it's selected). */
function LoopNote({ map, edgeId }: { map: CodeMap; edgeId: string }) {
  const cycle = loopCycle(map, edgeId);
  if (!cycle) return null;
  const names = cycle.nodes.map((id) => nameOf(map, id));
  return (
    <p className="loop-note small">
      <strong>A loop.</strong> It goes back to {names[0]}, so this runs round again: {names.join(' → ')} → {names[0]}.
    </p>
  );
}

/** Your side of a turn: the question. */
function You({ question: asked, about, said }: { question: string; about?: string; said?: string[] }) {
  // A question asked during the walkthrough carries its step at the start (step.ts); show it with what it's about.
  const { question, step } = splitStep(asked);
  const parts = [step && `the step “${step}”`, about].filter(Boolean);
  return (
    <div className="you">
      <p className="you-q">{question}</p>
      {parts.length > 0 && <span className="you-about">About {parts.join(', ')}</span>}
      {said?.map((x, i) => <p key={i} className="you-said"><span className="you-about">Then you said:</span> {x}</p>)}
    </div>
  );
}

/** One question and everything that came back for it. */
function Turn({ answer: a, state: s, dispatch, onFix, onFocus, onOffer, onInside }: { answer: Answer; state: State; dispatch: Dispatch<Action>; onFix: PanelProps['onFix']; onFocus: (id: string) => void; onOffer: PanelProps['onOffer']; onInside: PanelProps['onInside'] }) {
  const map = s.map!;
  const fix = a.fix ? s.fixes[a.fix.id] ?? null : null;
  // During the walkthrough the map shows its stop, so no reply is lit, and each can be shown (which ends it).
  const lit = a.id === s.shown && s.tour === null;
  const about = [...(a.selection.areas ?? []).map((id) => map.areas.find((x) => x.id === id)?.label ?? id), ...[...(a.selection.nodes ?? []), ...(a.selection.edges ?? []), ...(a.selection.absences ?? [])].map((id) => nameOf(map, id))].join(', ');
  const layer = layersOf(s).find((l) => l.answerId === a.id);
  const fixProblems = a.problems.filter((x) => x.startsWith('The proposed fix'));
  const otherProblems = a.problems.filter((x) => !x.startsWith('The proposed fix'));
  // What the reply relies on is lit on the map, so it isn't listed. Only say so when some of it didn't check out
  // (as the map is now: a later fix can confirm it, or remove it).
  const shaky = a.refs.filter((r) => r.status !== 'unknown' && checkOf(s.report, r.id)?.status === 'unconfirmed').map((r) => r.id);
  // Carrying on with a change that ended early: the working card says how it goes, in place of why it had stopped.
  const carryingOn = !!s.job && a.changed?.failed && s.job.kind === 'ask' && s.job.question === a.question && a === s.answers.at(-1);
  const known = (id: string) => [...map.nodes, ...map.edges, ...map.absences].some((x) => x.id === id);
  const onMap = a.moves.highlight.length > 0 || !!a.moves.focus || a.added.length > 0 || (a.screens ?? []).length > 0;

  return (
    <article className="turn">
      <You question={a.question} about={about || undefined} said={a.said} />
      {/* Saved before every reply came with an answer: the offer of a new map on its own. */}
      {a.offer && !a.concept ? (
        <OfferCard answer={a} busy={!!s.job} agent={s.agent} onOffer={onOffer} />
      ) : (
        <section className={cls('card', 'reply', lit && 'card-focus')}>
          <div className="reply-meta">
            <span>{a.source === 'map' ? 'From the map' : 'Looked in the code'}{a.ms !== undefined && <span title="From the question to the reply"> · {a.ms < 1000 ? 'under 1s' : duration(a.ms)}</span>}</span>
            {onMap && (lit
              ? <span className="reply-lit">Lit on the map</span>
              : <button className="link-btn small" onClick={() => dispatch({ type: 'show', answerId: a.id })}>Show on the map</button>)}
          </div>
          <MapRefs.Provider value={{ known, show: onFocus, drew: (id) => a.added.includes(id) }}>
            <Markdown text={a.concept} className="depth-text" />
          </MapRefs.Provider>
          {(a.notes ?? []).length > 0 && <AnswerCode mapId={s.mapId} answerId={a.id} count={a.notes!.length} stamp={s.report} />}
          {(a.screens ?? []).map((id) => {
            const show = screenOf(s.report, id);
            return show ? <ScreenView key={id} show={show} name={nameOf(map, id)} /> : null;
          })}
          {shaky.length > 0 && (
            <p className="warn small reply-warn">
              Relies on {shaky.length === 1 ? '1 thing' : `${shaky.length} things`} the checker couldn't confirm:{' '}
              {shaky.map((id, i) => (
                <span key={id}>
                  {i > 0 && ', '}
                  <button className="link-btn small" title="Show it on the map" onClick={() => onFocus(id)}>{nameOf(map, id)}</button>
                </span>
              ))}
            </p>
          )}
          {layer && (
            <div className="reply-added">
              <MapRefs.Provider value={{ known, show: onFocus }}>
                <span><AddedSays map={map} layer={layer} /></span>
              </MapRefs.Provider>
              <button className="link-btn small" onClick={() => dispatch({ type: 'layer', answerId: a.id, visible: !layer.visible })}>{layer.visible ? 'Hide' : 'Show'}</button>
            </div>
          )}
          {otherProblems.length > 0 && (
            <details className="problems-box"><summary>{otherProblems.length} thing{otherProblems.length === 1 ? '' : 's'} Claude found but couldn't confirm or show</summary><ul className="problems">{otherProblems.map((x) => <li key={x}>{x}</li>)}</ul></details>
          )}
          {/* Last, under everything the answer brought: a map of its own, if one would show it better. Nothing is drawn until they ask. */}
          {a.inside && map.nodes.some((n) => n.id === a.inside) && <InsideCard mapId={s.mapId} box={a.inside} name={nameOf(map, a.inside)} insides={s.insides} agent={s.agent} question={a.question} kind={a.kind ?? null} onOpen={() => onInside(a.inside!)} />}
          {a.insideArea && map.areas.some((x) => x.id === a.insideArea) && <InsideCard mapId={s.mapId} box={a.insideArea} area name={map.areas.find((x) => x.id === a.insideArea)!.label} insides={s.insides} agent={s.agent} question={a.question} kind={a.kind ?? null} onOpen={() => onInside(a.insideArea!, true)} />}
          {a.offer && <SuggestLine answer={a} agent={s.agent} onOffer={onOffer} />}
        </section>
      )}
      {fix && <FixCard fix={fix} map={map} onApprove={() => onFix(fix.proposal.id, 'approve')} onReject={() => onFix(fix.proposal.id, 'reject')} onUndo={() => onFix(fix.proposal.id, 'undo')} />}
      {a.changed && !carryingOn && <ChangedCard answer={a} mapId={s.mapId} stamp={s.report} again={!s.job && s.failure?.answerId === a.id ? <TryAgain mapId={s.mapId} onError={(message) => dispatch({ type: 'error', message })} /> : null} />}
      {fixProblems.length > 0 && (
        <Card eyebrow="The proposed fix can't be applied" tone="dead"><ul className="problems">{fixProblems.map((x) => <li key={x}>{x.replace('The proposed fix can\'t be applied: ', '')}</li>)}</ul><p className="muted small">Ask again, or ask for a smaller change.</p></Card>
      )}
    </article>
  );
}

/** After the acknowledgement of a change they asked for: what the agent changed, once it has (or why it stopped). */
function ChangedCard({ answer: a, mapId, stamp, again }: { answer: Answer; mapId: string; stamp: unknown; again: ReactNode }) {
  const c = a.changed!;
  return (
    <section className={cls('card', 'reply', 'reply-changed', c.failed && 'failed')}>
      <div className="reply-meta">
        <span>{c.failed ? 'The change wasn’t finished' : 'Changed the code'}<span title="From the acknowledgement to the report"> · {duration(c.ms)}</span></span>
      </div>
      <Markdown text={c.concept} className="depth-text" />
      {(c.notes ?? []).length > 0 && <AnswerCode mapId={mapId} answerId={a.id} count={c.notes!.length} stamp={stamp} of="changed" />}
      {again}
    </section>
  );
}

/**
 * Under a reply: a map of its own that would show it better, made only if they ask. One button: open the saved map that
 * covers it, or make the new one (and when they asked for a new map and a saved one covers it, both). Named in a few
 * words (`title`, or the question cut short); the whole question is in its tooltip.
 */
function SuggestLine({ answer, agent, onOffer }: { answer: Answer; agent: PageAgent; onOffer: PanelProps['onOffer'] }) {
  const o = answer.offer!;
  const name = o.title ?? short(o.existing?.question ?? o.question);
  if (o.status === 'mapped') {
    return o.mapId ? <div className="suggest-line"><a className="suggest-btn" href={pageUrl(o.mapId)} title={o.question}>↗ Open “{name}”</a></div> : null;
  }
  if (o.status !== 'pending') return null;
  const make = <button className={o.existing ? 'link-btn small' : 'suggest-btn'} title={o.question} onClick={() => onOffer(answer.id, 'map')}>{o.existing ? 'Make a new one' : <>+ New map: {name}{kindTag(answer.kind)}</>}</button>;
  return (
    <div className="suggest-line">
      {o.existing && <a className="suggest-btn" href={pageUrl(o.existing.id)} title={o.existing.question}>↗ Open “{name}”</a>}
      {asksInChat(agent) ? (!o.existing && <span className="muted small">For a map of “{name}”, ask for a new map in the {agent.name} chat.</span>) : (!o.existing || o.asked) && make}
    </div>
  );
}

function OfferCard({ answer, busy, agent, onOffer }: { answer: Answer; busy: boolean; agent: PageAgent; onOffer: (answerId: string, choice: 'map' | 'words') => void }) {
  const o = answer.offer!;
  const eyebrow = o.asked ? 'A map of its own' : 'A different part of the app';
  if (o.status === 'mapped') {
    return (
      <Card eyebrow={eyebrow}>
        <p className="muted">You made a new map for this.</p>
        {o.mapId && <div className="btns"><a className="btn primary" href={pageUrl(o.mapId)}>Open it</a></div>}
      </Card>
    );
  }
  if (o.status === 'answered') {
    return <Card eyebrow={eyebrow}><p className="muted">Answered in words, below.</p></Card>;
  }
  return (
    <Card eyebrow={eyebrow} tone="ai">
      <p>{o.asked ? `A new map for “${o.question}”${shownAs(answer.kind)}.` : `This is about a different part of the app than this map shows. A new map would answer it${shownAs(answer.kind)}.`}</p>
      {o.existing && <p>There's already a map for it: “{o.existing.question}”.</p>}
      {asksInChat(agent) ? (
        <>
          {o.existing && <div className="btns"><a className="btn primary" href={pageUrl(o.existing.id)}>Open that map</a></div>}
          {/* Why, when there's a reason to give, is said in the question box below. */}
          <p className="chat-hint"><strong>To map it, ask for a new map in the {agent.name} chat.</strong></p>
        </>
      ) : (
        <div className="btns">
          {o.existing && <a className="btn primary" href={pageUrl(o.existing.id)}>Open that map</a>}
          <button className={o.existing ? 'btn' : 'btn primary'} onClick={() => onOffer(answer.id, 'map')}>Make a new map for this</button>
          <button className="btn" disabled={busy} onClick={() => onOffer(answer.id, 'words')} title={busy ? `${agent.name} is still working on this map` : undefined}>Just answer in words</button>
        </div>
      )}
    </Card>
  );
}

/** What a selected box or arrow is, shown in a bubble beside it on the map (`bubble.tsx`), not in the conversation. */
// Selecting it already puts it in the question box (a chip there), so the bubble has no ask button of its own.
/**
 * What a reply drew on the map: each new box or gap by name, as a chip like the reply's own links (so a box the reply's
 * text didn't name is still tied to it), the arrows counted, and the ways through it drew over what was there.
 */
function AddedSays({ map, layer }: { map: CodeMap; layer: { ids: string[]; ways: { branch: string }[] } }) {
  const names = [...new Set(layer.ways.map((w) => w.branch))].map((n) => `“${n}”`);
  const ways = names.length ? `the ${names.length === 1 ? 'way' : 'ways'} ${names.join(' and ')}` : '';
  const parts = layer.ids.filter((id) => map.nodes.some((n) => n.id === id) || map.absences.some((x) => x.id === id));
  const arrows = layer.ids.filter((id) => map.edges.some((e) => e.id === id)).length;
  if (!parts.length && !arrows) return <>Drew {ways} on the map</>;
  const items: ReactNode[] = parts.map((id) => <MapRef key={id} id={id}>{nameOf(map, id)}</MapRef>);
  if (arrows) items.push(<span key="arrows">{arrows} {arrows === 1 ? 'arrow' : 'arrows'}</span>);
  return (
    <>
      Added{' '}
      {items.map((x, i) => <span key={i}>{i > 0 && (i === items.length - 1 ? ' and ' : ', ')}{x}</span>)}
      {' '}to the map{ways && `, and ${ways}`}
    </>
  );
}

/** What a placeholder does instead of its job, after its name. */
const STUB_SAYS = { empty: 'is empty', 'not-implemented': 'says it isn’t implemented yet', 'fixed-value': 'returns a fixed value' } as const;

export function Selected({ mapId, map, report, ids, area, onClose, extra }: { mapId: string; map: CodeMap; report: CheckReport | null; ids: string[]; area?: string; onClose: () => void; extra?: ReactNode }) {
  const [diffShown, setDiffShown] = useDiffShown();
  // The cited line whose code is open under its chip, for this item only: each box starts as its list of lines.
  const [opened, setOpened] = useState<{ item: string; at: string; n: number } | null>(null);
  const close = <button className="card-close" aria-label="Close" title="Close (Esc)" onClick={onClose}>×</button>;
  // A whole area: its steps, and what's in it (`extra`), when the code finds enough in it.
  const picked = area ? map.areas.find((a) => a.id === area) : undefined;
  if (picked) {
    const steps = map.nodes.filter((n) => n.area === picked.id);
    return (
      <Card eyebrow="Area" title={picked.label} className="card-selected">
        {close}
        <p className="muted small">{steps.length === 1 ? 'One step' : `${steps.length} steps`}: {steps.map((n) => n.name).join(', ')}.</p>
        {extra}
      </Card>
    );
  }
  if (ids.length > 1) {
    return (
      <Card eyebrow={`Asking about ${ids.length} things`} className="card-selected">
        {close}
        <Chips map={map} ids={ids.map((id) => ({ id, status: checkOf(report, id)?.status ?? 'unknown' }))} onPick={() => undefined} />
      </Card>
    );
  }
  const id = ids[0]!;
  const node = map.nodes.find((n) => n.id === id);
  const edge = map.edges.find((e) => e.id === id);
  const gap = map.absences.find((a) => a.id === id);
  const c = checkOf(report, id);
  const evidence = node?.evidence ?? edge?.evidence ?? [];
  const evidenceChecks = c && 'evidence' in c && c.evidence ? c.evidence : [];
  const what = node ? 'Step' : edge ? 'Connection' : 'Missing connection';
  const proposal = c?.proposal ?? null;
  const note = (node ?? edge)?.proposed?.note;
  const change = c && 'change' in c ? c.change ?? null : null;
  const stub = node && c && 'stub' in c && c.status === 'confirmed' && !node.proposed ? c.stub ?? null : null;
  const since = report?.since?.commit?.slice(0, 7) ?? 'the commit this map is compared with';
  const gapCheck = gap ? report?.absences[gap.id] ?? null : null;
  return (
    <Card eyebrow={what} title={nameOf(map, id)} tone={gap ? 'dead' : undefined} className="card-selected">
      {close}
      {node?.explain?.concept && <Markdown text={node.explain.concept} className="depth-text" />}
      {extra}
      {edge && <LoopNote map={map} edgeId={edge.id} />}
      {node && screenOf(report, node.id) && <ScreenView show={screenOf(report, node.id)!} name={node.name} />}
      {proposal && (
        <div className={cls('proposal-note', `proposal-note-${proposal.state}`)}>
          <strong>{PROPOSAL_SAYS[proposal.kind][proposal.state]}</strong>
          {note && <> {note}</>}
        </div>
      )}
      {stub && (
        <div className="stub-note">
          <strong>Not built yet.</strong> <code>{stub.symbol.slice(stub.symbol.indexOf('#') + 1)}</code> (line {stub.line}) {STUB_SAYS[stub.why]}{stub.why === 'fixed-value' && stub.marker ? <> (<em>{stub.marker}</em>)</> : null}, so this step doesn't do its job yet.
        </div>
      )}
      {change && (
        <div className={cls('change-note', `change-note-${change.kind}`)}>
          <div className="change-head">
            <span>
              <strong>{CHANGE_SAYS[change.kind]} {since}.</strong>
              {change.kind === 'changed' && !change.diff && ' Code it cites is new since then.'}
              {change.kind === 'removed' && ' It was in the code then and is gone now.'}
              {change.diff && <DiffSize diff={change.diff} />}
            </span>
            {/* The diff can be long, so it starts closed, like the code. */}
            {change.diff && <button className="link-btn small" onClick={() => setDiffShown(!diffShown)}>{diffShown ? 'Hide what changed' : 'Show what changed'}</button>}
          </div>
          {change.kind === 'changed' && (node?.before || node?.after || node?.nameBefore) && (
            <dl className="change-delta">
              {node.nameBefore && <div><dt>Was</dt><dd>{node.nameBefore}</dd></div>}
              {node.before && <div><dt>Then</dt><dd>{node.before}</dd></div>}
              {node.after && <div><dt>Now</dt><dd>{node.after}</dd></div>}
            </dl>
          )}
          {change.diff && diffShown && <pre className="diff">{change.diff.map((l, i) => <span key={i} className={l.startsWith('+ ') ? 'add' : l.startsWith('- ') ? 'del' : ''}>{l}{'\n'}</span>)}</pre>}
        </div>
      )}
      {gap && gapCheck && (
        <p>
          {gapCheck.found > gap.matches
            ? 'This may no longer be missing: the search below now finds something.'
            : 'Nothing in the code connects these, going by this search.'}{' '}
          Searched {gapCheck.searched ?? '?'} {gapCheck.searched === 1 ? 'file' : 'files'}{gap.search.paths ? <> in <code>{gap.search.paths.join(', ')}</code></> : ' (the whole repo)'} for <code>{gap.search.pattern}</code>: {gapCheck.found} {gapCheck.found === 1 ? 'match' : 'matches'}.
        </p>
      )}
      {c && c.status === 'unconfirmed' && <div className="warn small">Couldn't confirm against the code: {c.reasons.join('; ')}</div>}
      {evidence.length > 0 && (
        <div className="basis">
          <div className="eyebrow">{change?.kind === 'removed' ? `In the code as it was at ${since}` : 'In the code'}</div>
          <div className="cites">
            {evidence.map((e, i) => {
              const ok = evidenceChecks[i]?.ok ?? false;
              const line = evidenceChecks[i]?.foundAt ?? e.line;
              // A cited line is the switch for its own code: click it to open that code right under it, click it again
              // to close it. One open at a time. A line the checker didn't find has nowhere to go.
              const at = `${e.file}:${line}`;
              const open = opened?.item === id && opened.at === at;
              if (!ok) return <span key={i} className="chip static chip-unconfirmed"><span className="qmark">?</span>{e.file}:{line}</span>;
              return (
                <div key={i} className={cls('cite-row', open && 'cite-open')}>
                  <button
                    className={cls('chip cite', open && 'chip-open')}
                    aria-expanded={open}
                    title={open ? 'Hide the code' : 'Show the code at this line'}
                    onClick={() => setOpened((o) => (open ? null : { item: id, at, n: (o?.n ?? 0) + 1 }))}
                  >
                    <span className="tick">✓</span>{e.file}:{line}
                  </button>
                  {open && (node || edge) && <ItemCode mapId={mapId} itemId={id} change={change?.kind ?? null} since={since} stamp={report} jump={opened} cite={{ file: e.file, line }} />}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </Card>
  );
}

/** How many lines a diff adds and takes away, as on the box's badge. */
function DiffSize({ diff }: { diff: string[] }) {
  const added = diff.filter((l) => l.startsWith('+ ')).length;
  const removed = diff.filter((l) => l.startsWith('- ')).length;
  return (
    <span className="diff-size">
      {added > 0 && <span className="add"> +{added}</span>}
      {removed > 0 && <span className="del"> −{removed}</span>}
    </span>
  );
}
