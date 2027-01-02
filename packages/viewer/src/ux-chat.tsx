// The conversation on a design page, beside the canvas and always there: what the person says about what they see, and
// what the agent answers, draws and changes. It is one conversation with the agent they started this from, so nothing
// here says what kind of message something is: a question, a wish or "no, quieter" is typed in the same box.
// What was on show and what they clicked goes along with a message, and shows over the box before it is sent.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, pageUrl, type JobInfo } from './api';
import { AttachButton, Pictures, type Attach } from './attach';
import { SentPictures } from './use-attach';
import { Drawn } from './drawn';
import { followTarget, latestBelow } from './follow';
import { FlowRefs } from './flow-ref';
import { Markdown } from './markdown';
import { NowLine } from './now-line';
import { FlowThumb, type Size } from './ux-flow';
import { cardFor } from './ux-layout';
import { isLive, type Values } from './frame-talk';
import { createShared, SharedValues } from './shared';
import { kindOf } from './ux-screen';
import type { Look } from './ux-look';
import { flowsIn, sameFlow, sizeIn, unmarked, type OnFlow, type Pointed, type Showing } from './ux-state';
import type { UxState, UxTurn } from './types';
import { workingOn } from './working';

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

type Place = { after: string | null; before: string | null; text: string };
/** What a message was about: the screen, the version of it on show, what was clicked, or the place in the flow or the screens picked in it. */
function AboutLine({ about: a, known, onLook }: { about: { box: string | null; name: string; on?: { tag: string; text: string }; showing?: string; flow?: string; place?: Place; picked?: { id: string; name: string }[] }; known: (id: string | null) => boolean; onLook: (at: Look, ...more: Look[]) => void }) {
  if (!a.box && !a.on && !a.showing && !a.flow && !a.place && !a.picked) return null;
  const parts: ReactNode[] = [];
  if (a.flow) parts.push(`“${a.flow}”`);
  if (a.place) {
    const [first, second] = [a.place.after, a.place.before].flatMap((id) => (id && known(id) ? [{ id, part: null }] : []));
    const text = a.place.text[0]!.toUpperCase() + a.place.text.slice(1);
    parts.push(first ? <button className="linklike" onClick={() => onLook(first, ...(second ? [second] : []))}>{text}</button> : text);
  }
  if (a.picked) {
    const names = a.picked.map((s) => s.name).join(', ');
    const [first, ...rest] = a.picked.filter((s) => known(s.id)).map((s) => ({ id: s.id, part: null }));
    parts.push(first ? <button className="linklike" onClick={() => onLook(first, ...rest)}>{names}</button> : names);
  }
  if (a.box) parts.push(known(a.box) ? <button className="linklike" onClick={() => onLook({ id: a.box!, part: a.on?.text ?? null })}>{a.name}</button> : a.name);
  if (a.showing) parts.push(`“${a.showing}”`);
  if (a.on) parts.push(<>the {kindOf(a.on.tag)} “{cut(a.on.text, 32)}”</>);
  return <p className="ux-about">{parts.map((x, i) => <span key={i}>{i > 0 && ' · '}{x}</span>)}</p>;
}

/** The first screens of a flow that is all new: how they look can be what sets it apart, not only their order. */
const firstDrawn = (v: UxTurn['flows'][number]) => v.flow.screens.flatMap((s) => v.sketches[s.id] ?? []).slice(0, 3);

/** In a small picture of one, a script runs as it does where it starts, and what it sets stays there. */
function Small({ v, at, label, values }: { v: string; at: Size; label: string; values: Values | undefined }) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const own = useMemo(() => createShared(values), [v]);
  return <SharedValues.Provider value={own}><Drawn v={v} width={at.width} height={at.height} label={label} /></SharedValues.Provider>;
}
/** Only its shape says what sets it apart: it holds things to operate, or frames of all sizes. */
const byShape = (v: UxTurn['flows'][number]) => Object.keys(v.sizes).length > 0 || Object.values(v.sketches).some(isLive);

function Turn({ turn: e, ux, job, agent, drawnAt, known, showing, way, fresh, onLook, onShow, onWay, onStop, onUndo, onDrop }: {
  turn: UxTurn; ux: UxState; job: JobInfo | null; agent: string; drawnAt: Size | null; known: (box: string | null) => boolean; showing: Showing | null; way: OnFlow | null; /** Nothing of the flow is in the code yet. */ fresh: boolean;
  onLook: (at: Look, ...more: Look[]) => void; onShow: (s: Showing, built: boolean) => void; onWay: (f: OnFlow | null) => void; onStop: () => void; onUndo: () => void; onDrop: () => void;
}) {
  const drawn = e.versions.filter((v) => v.v);
  return (
    <li className={`ux-turn ux-turn-${e.status}`}>
      <AboutLine about={e} known={known} onLook={onLook} />
      <p className="ux-said">{e.said}</p>
      <SentPictures images={e.images} />
      {e.also?.map((a, i) => (
        <div key={i} className="ux-also">
          <AboutLine about={a} known={known} onLook={onLook} />
          <p className="ux-said">{a.said}</p>
          <SentPictures images={a.images} />
          {a.unheard && <p className="muted small">{agent} stopped before it got to this.</p>}
        </div>
      ))}
      {e.reply && <div className="ux-reply"><Markdown text={e.reply} /></div>}
      {e.flows.length > 0 && (
        <div className="ux-versions">
          {e.flows.map((v) => {
            const at = { turn: e.id, name: v.name };
            return (
              <button key={v.name} className="ux-version ux-version-flow" aria-pressed={!!way && sameFlow(way, at)} title={v.built ? 'This is how the app goes now' : v.lines.join('\n')} onClick={() => onWay(v.built ? null : at)}>
                {fresh && firstDrawn(v).length && !byShape(v) ? (
                  <span className="ux-version-picture ux-version-screens">{firstDrawn(v).map((d) => { const s = v.size ?? drawnAt!; return <span key={d} className={s.width > s.height ? 'ux-wide' : undefined} style={{ aspectRatio: `${s.width} / ${s.height}` }}><Drawn v={d} width={s.width} height={s.height} label={v.name} /></span>; })}</span>
                ) : <span className="ux-version-picture"><FlowThumb flow={fresh ? unmarked(v.flow) : v.flow} cards={Object.fromEntries(v.flow.screens.map((s) => [s.id, cardFor(sizeIn(ux, v, s.id))]))} at={v.board?.at} /></span>}
                <span>{v.name}{v.built && ' ✓'}</span>
              </button>
            );
          })}
        </div>
      )}
      {drawnAt && drawn.length > 0 && (
        <div className="ux-versions">
          {drawn.map((v) => {
            const at = v.size ?? drawnAt;
            const on = showing?.turn === e.id && showing.name === v.name && showing.screen === v.screen;
            return (
              <button key={`${v.screen}-${v.name}`} className={`ux-version ux-version-${at.frame}`} aria-pressed={on} title={v.built ? 'This is in the code now' : 'Look at it'} onClick={() => onShow({ turn: e.id, name: v.name, screen: v.screen }, v.built)}>
                <span className="ux-version-picture" style={{ aspectRatio: `${at.width} / ${at.height}` }}><Small v={v.v!} at={at} label={v.name} values={(flowsIn(ux).find((f) => f.name === e.flow) ?? ux).board?.values} /></span>
                <span>{v.name}{v.built && ' ✓'}</span>
              </button>
            );
          })}
        </div>
      )}
      {e.another && <a className="btn ux-another" href={pageUrl(e.another.id)}>{e.another.name} →</a>}
      {e.status === 'working' && (
        <div className="ux-now" role="status">
          <p><i className="building-dot" aria-hidden="true" />{job ? workingOn(job, agent) : `${agent} is working`}</p>
          {job?.now && <NowLine now={job.now} />}
          {job?.quiet && <p className="muted small">{job.quiet}</p>}
          {job && !job.stopping && <button className="link-btn small" onClick={onStop}>Stop</button>}
        </div>
      )}
      {e.status === 'waiting' && <p className="muted small">Next <button className="link-btn small" onClick={onDrop}>Take it back</button></p>}
      {e.status === 'undone' && <p className="muted small">Undone: the code is as it was before this.</p>}
      {e.status !== 'undone' && !!e.files?.length && (
        <p className="muted small" title={e.files.join('\n')}>Changed {e.files.length === 1 ? '1 file' : `${e.files.length} files`} {e.undoable && <button className="link-btn small" title="Puts the files it changed back as they were" onClick={onUndo}>Undo</button>}</p>
      )}
    </li>
  );
}

export function Chat({ mapId, ux, job, agent, drawnAt, carried, screen, on, showing, way, asked, closed, attach, onLook, onPoint, onShow, onWay, onClear, onSend, onSent, onError }: {
  mapId: string; ux: UxState; job: JobInfo | null; agent: string; drawnAt: Size | null;
  /** What goes with a message from the frames: the version of the flow it is about once what they set is kept, and what happened in them. */
  carried: () => Promise<Record<string, unknown>>;
  /** The screen that is open. */
  screen: { id: string; name: string } | null;
  /** What they clicked on it. */
  on: Pointed | null;
  showing: Showing | null;
  /** The version of the flow on show. */
  way: OnFlow | null;
  /** The place or the screens in the flow they are saying something about: this box's messages are about it too. */
  asked: { text: string; body: Record<string, unknown> } | null;
  /** Why nothing can be said here, when that is so. */
  closed: string | null;
  /** The pictures that go with what they say. */
  attach: Attach;
  /** Go to what a link names; and light it while the link is pointed at. */
  onLook: (at: Look, ...more: Look[]) => void;
  onPoint: (at: Look | null) => void;
  onShow: (s: Showing, built: boolean) => void;
  onWay: (f: OnFlow | null) => void;
  onClear: () => void;
  /** As they press Send, and once the server has it. */
  onSend: () => void;
  onSent: () => void;
  onError: (m: string) => void;
}) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const turns = ux.edits;
  const last = turns.at(-1);
  const working = turns.some((e) => e.status === 'working');
  const there = useMemo(() => new Set([ux.flow, ...flowsIn(ux).map((v) => v.flow)].flatMap((f) => f.screens.map((s) => s.id))), [ux]);
  const known = (id: string | null) => !!id && there.has(id);
  // Something was clicked: they are about to say something about it.
  useEffect(() => { if (on) box.current?.focus({ preventScroll: true }); }, [on]);
  // The newest turn is kept in view as it grows, unless they are reading something older.
  const count = useRef(0);
  useEffect(() => {
    const el = list.current;
    const turn = el?.querySelector('.ux-turn:last-child');
    if (!el || !turn) return;
    const [view, at] = [el.getBoundingClientRect(), turn.getBoundingClientRect()];
    if (count.current !== turns.length || !latestBelow(view.bottom, at.top)) el.scrollTop = followTarget(el.scrollTop, view.top, at.top);
    count.current = turns.length;
  }, [turns.length, last?.status, last?.reply, last?.versions.length, last?.flows.length, last?.also?.length]);
  const refs = useMemo(() => ({ known, show: (id: string, part: string | null) => onLook({ id, part }), point: onPoint }), [there, onLook, onPoint]);
  const act = (p: Promise<unknown>) => void p.catch((e: Error) => onError(e.message));
  const send = () => {
    const said = text.trim();
    if (!said || sending) return;
    setSending(true);
    onSend();
    carried().then((c) => attach.sendWith((images) => api.ux(mapId, 'message', { box: screen?.id ?? null, on: on && { tag: on.tag, text: on.text }, showing: showing?.name, ...c, ...asked?.body, images, said })))
      .then(() => { setText(''); if (box.current) box.current.style.height = 'auto'; onSent(); }, (e: Error) => onError(e.message))
      .finally(() => setSending(false));
  };
  const about = [way && `“${way.name}”`, screen?.name, showing && `“${showing.name}”`, asked?.text].filter(Boolean).join(' · ');
  return (
    <section className="ux-chat" aria-label="Conversation">
      <div className="ux-turns" ref={list}>
        {!turns.length && <p className="ux-hello muted">Ask {agent} about these screens, or say what should be different. Press + to say something about that place in the flow, or open a screen and click the part you mean.</p>}
        <FlowRefs.Provider value={refs}>
          <ol>
            {turns.map((e) => (
              <Turn
                key={e.id} turn={e} ux={ux} job={e.status === 'working' ? job : null} agent={agent} drawnAt={drawnAt} known={known} showing={showing} way={way} fresh={!ux.flow.screens.length} onLook={onLook} onShow={onShow} onWay={onWay}
                onStop={() => act(api.stopWork(mapId))} onUndo={() => act(api.ux(mapId, 'undo', { edit: e.id }))} onDrop={() => act(api.ux(mapId, 'drop', { edit: e.id }))}
              />
            ))}
          </ol>
        </FlowRefs.Provider>
      </div>
      {closed ? <p className="ux-say muted small">{closed}</p> : (
        <form className="ux-say" onSubmit={(e) => { e.preventDefault(); send(); }}>
          {(about || on) && (
            <p className="ux-say-about">
              <span>{about}{about && on && ' · '}{on && <>the {kindOf(on.tag)} <strong>{cut(on.text, 48)}</strong></>}</span>
              {on && <button type="button" className="ux-say-clear" aria-label="Not about this part" title="Not about this part" onClick={onClear}>×</button>}
            </p>
          )}
          {on?.sample && <p className="muted small">Sample text: the app fills this in.</p>}
          <textarea
            ref={box} rows={2} value={text} maxLength={4000} aria-label={`Say something to ${agent}`}
            placeholder={working ? `Add something while ${agent} works` : on ? 'What about it?' : screen ? 'Ask about this screen, or say what should be different' : 'Ask about the flow, or say what should be different'}
            onChange={(e) => { setText(e.target.value); e.target.style.height = 'auto'; e.target.style.height = `${Math.min(e.target.scrollHeight + 2, 200)}px`; }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
          />
          <Pictures attach={attach} />
          <div className="ux-say-end"><AttachButton attach={attach} /><button className="btn primary" disabled={!text.trim() || sending}>Send</button></div>
        </form>
      )}
    </section>
  );
}
