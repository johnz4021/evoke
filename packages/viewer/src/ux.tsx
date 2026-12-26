// The page for working on an app's design (`/ux/<id>`): its screens, drawn from their code, in the order people go
// through them, and beside them the conversation about them (ux-chat.tsx). Two levels: the flow, where screens are
// moved, added and taken out (a plan until it is built), and one screen, opened, where anything on it can be pointed at.
// What the agent draws takes the screen's place there, to look at and choose from. Nobody has to run the app or switch
// to it to look; where it can be run, its real screens can take the drawings' place.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, connect, pageUrl } from './api';
import { asksInChat, updatedAgent } from './asking';
import { NowLine } from './panel';
import { PermissionBar } from './permission';
import { PicturesBar, RealScreensContext, waitingFor } from './pictures';
import { screenOf } from './screen';
import { StopButton } from './stop';
import { Drawn } from './drawn';
import { findPart } from './drawn-parts';
import { FlowCanvas, Looks, NotYet, type CardState } from './ux-flow';
import { beside, cardFor, type Spot } from './ux-layout';
import { Chat } from './ux-chat';
import { Flip, OpenScreen, type Versions } from './ux-screen';
import type { UxState, UxTurn } from './types';
import { looksIn, type Look } from './ux-look';
import { offered, onEvent, sameVersion, START, versionsIn, type Page, type Pointed, type Showing } from './ux-state';

/** What the live screens are doing, in the top bar. */
function LiveStatus({ ux, busy, onRedraw }: { ux: UxState; busy: boolean; onRedraw: () => void }) {
  const { state, text, refreshing } = ux.live;
  const old = Object.values(ux.drawings?.screens ?? {}).filter((s) => s.stale).length;
  if (old && !busy) return <span className="map-status off">The code of {old === 1 ? 'a screen' : `${old} screens`} was changed <button className="linklike" onClick={onRedraw}>Draw {old === 1 ? 'it' : 'them'} again</button></span>;
  if (state === 'failed') return <span className="map-status off" title={text}>The app doesn’t start right now</span>;
  if (state === 'starting') return <span className="map-status building" role="status"><i className="building-dot" aria-hidden="true" />Starting a private copy of the app</span>;
  if (state === 'off') return null;
  if (refreshing.length) return <span className="map-status building" role="status"><i className="building-dot" aria-hidden="true" />Updating {refreshing.length === 1 ? 'a screen' : `${refreshing.length} screens`}</span>;
  return <span className="map-status ok" title="A private copy of the app runs with sample data. When its code changes, here or in your editor, the screens are pictured again. What its servers do isn't tried.">Up to date with the code</span>;
}

/** What to show of a screen from before its last change. */
const beforeOf = (e: UxTurn | undefined) => (e?.before ? { capture: e.before } : e?.drawnBefore ? { drawn: e.drawnBefore } : null);

/** The planned changes to the flow: what they are, what they'd break, and Build (then they're listed as a change). */
function PlanBar({ mapId, ux, still, onStill, onError }: { mapId: string; ux: UxState; still: boolean; onStill: (v: boolean) => void; onError: (m: string) => void }) {
  const go = (what: 'unstep' | 'look' | 'build', body?: Record<string, unknown>) => void api.ux(mapId, what, body).catch((e: Error) => onError(e.message));
  const look = ux.look;
  return (
    <section className="ux-plan" aria-label="Planned changes to the flow">
      <div className="ux-plan-head">
        <h2>{ux.steps.length === 1 ? '1 planned change' : `${ux.steps.length} planned changes`}</h2>
        <button className="link-btn small" aria-pressed={still} onClick={() => onStill(!still)}>{still ? 'Show with the changes' : 'Show as it is now'}</button>
      </div>
      <ol className="ux-lines">
        {ux.steps.map((s, i) => <li key={s.id}>{ux.lines[i]}<button className="link-btn small" onClick={() => go('unstep', { step: s.id })} aria-label={`Forget: ${ux.lines[i]}`}>Forget it</button></li>)}
      </ol>
      {look && (look.state === 'working'
        ? <p className="muted small" role="status"><i className="building-dot" aria-hidden="true" /> Reading the code around these screens</p>
        : <div className="ux-look"><p>{look.state === 'failed' ? `That couldn’t be checked: ${look.text}` : look.text}</p>{look.notes.filter((n) => !n.screen).map((n, i) => <p key={i}>{n.text}</p>)}</div>)}
      <div className="btns">
        <button className="btn primary" onClick={() => go('build')}>Build</button>
        {!look && <button className="btn" onClick={() => go('look')}>What would this break?</button>}
        <button className="link-btn small" onClick={() => go('unstep')}>Forget all of it</button>
      </div>
    </section>
  );
}

/** Name a new screen and say what is on it; or, later, say it differently. */
function ScreenForm({ title, name: was = '', about: said = '', done, onSave, onCancel }: { title: string; name?: string; about?: string; done: string; onSave: (name: string, about: string) => Promise<unknown>; onCancel: () => void }) {
  const [name, setName] = useState(was);
  const [about, setAbout] = useState(said);
  const [error, setError] = useState<string | null>(null);
  return (
    <form className="ux-form" onSubmit={(e) => { e.preventDefault(); if (name.trim()) onSave(name.trim(), about.trim()).then(onCancel, (x: Error) => setError(x.message)); }}>
      <h2>{title}</h2>
      <label>What is it called?<input autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Confirm your booking" /></label>
      <label>What is on it?<textarea rows={3} value={about} maxLength={1000} onChange={(e) => setAbout(e.target.value)} placeholder="The date and time they picked, what it costs, and a button to confirm" /></label>
      {error && <p className="warn small" role="alert">{error}</p>}
      <div className="btns"><button className="btn primary" disabled={!name.trim()}>{done}</button><button type="button" className="btn" onClick={onCancel}>Cancel</button></div>
    </form>
  );
}

export function DesignPage({ mapId, onStopped }: { mapId: string; onStopped: () => void }) {
  const [p, setP] = useState<Page>(START);
  const [open, setOpenScreen] = useState<string | null>(null);
  const [showing, setShowing] = useState<Showing | null>(null);
  const [on, setOn] = useState<Pointed | null>(null);
  // What a reply is about, outlined where it is; the canvas goes there when `look` is another object.
  const [look, setLook] = useState<{ at: readonly Look[] } | null>(null);
  const [hint, setHint] = useState<Look | null>(null);
  const setOpen = useCallback((id: string | null, version: Showing | null = null) => { setOpenScreen(id); setShowing(version); setOn(null); setLook(null); }, []);
  const [adding, setAdding] = useState<Spot | null>(null);
  const [still, setStill] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api.get(mapId).then(
      (r) => setP((was) => ({
        ...was, meta: r.meta, question: r.map?.question ?? r.job?.question ?? r.failure?.question ?? '', report: r.report, job: r.job, ux: r.ux ?? null, pictures: r.pictures ?? null, agent: updatedAgent(was.agent, r.agent),
        phase: r.map ? 'ready' : r.job ? 'making' : r.failure ? 'failed' : 'missing', error: r.failure?.error ?? null,
      })),
      () => setP((was) => ({ ...was, phase: 'missing' })),
    );
  }, [mapId]);
  useEffect(() => connect((e) => setP((was) => onEvent(was, e, mapId)), (on) => { if (on) load(); }, onStopped, mapId, true), [mapId, load, onStopped]);
  useEffect(() => { document.title = p.question ? `${p.question} · design` : 'illuminate'; }, [p.question]);
  // What went wrong goes away by itself.
  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 9000);
    return () => clearTimeout(t);
  }, [error]);
  // The screen being looked at is pictured first when the code changes.
  useEffect(() => { if (p.phase === 'ready') void api.ux(mapId, 'focus', { box: open }).catch(() => {}); }, [mapId, open, p.phase]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { if (on) setOn(null); else if (adding) setAdding(null); else if (look && !open) setLook(null); else setOpen(null); } };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [adding, on, look, open, setOpen]);
  // What was just drawn of the screen they have open takes its place; one that was built is the screen itself now.
  const seen = useRef<Showing[] | null>(null);
  useEffect(() => {
    if (!p.ux) return;
    const all = versionsIn(p.ux);
    const fresh = seen.current ? all.find((v) => v.screen === open && open && !v.built && !seen.current!.some((s) => sameVersion(s, v))) : undefined;
    seen.current = all;
    if (fresh) setShowing({ turn: fresh.turn, name: fresh.name, screen: fresh.screen });
    else setShowing((was) => (was && !all.some((v) => sameVersion(v, was) && !v.built) ? null : was));
  }, [p.ux, open]);

  // A reply came in while they look at the flow: the canvas goes to what it links to, unless they have moved it since
  // they last said something. With a screen open they stay on it, and what it names there is outlined.
  const moved = useRef(false);
  const replied = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!p.ux) return;
    const now = p.ux.edits.filter((e) => e.reply);
    const fresh = replied.current ? now.filter((e) => !replied.current!.has(e.id) && e.status !== 'failed').at(-1) : undefined;
    replied.current = new Set(now.map((e) => e.id));
    if (!fresh || adding || (!open && (showing || moved.current))) return;
    const at = looksIn(fresh.reply!).filter((l) => (open ? l.id === open && l.part : p.ux!.planned.screens.some((s) => s.id === l.id)));
    if (at.length) setLook({ at });
  }, [p.ux, open, showing, adding]);

  const ux = p.ux;
  const planning = !!ux?.steps.length;
  useEffect(() => { if (!planning) setStill(false); }, [planning]);
  const flow = ux ? (still ? ux.flow : ux.planned) : null;
  const added = useMemo(() => new Map((ux?.steps ?? []).flatMap((s) => (s.kind === 'add' ? [[s.screen, s] as const] : []))), [ux?.steps]);
  const coming = waitingFor(p.pictures);
  const drawings = ux?.drawings ?? null;
  const drawing = p.pictures?.state === 'working';
  const size = useMemo(() => cardFor(drawings), [drawings?.frame]);
  const drawnAt = useMemo(() => drawings && { frame: drawings.frame, width: drawings.width, height: drawings.height }, [drawings?.frame]);
  const cards = useMemo(() => {
    const out: Record<string, CardState> = {};
    if (!ux || !flow) return out;
    const active = ux.edits.find((e) => e.status === 'working');
    const writing = !!p.job?.building?.files.length;
    for (const s of flow.screens) {
      const step = added.get(s.id);
      const shot = screenOf(p.report, s.id);
      const show = shot?.kind === 'capture' ? shot : null;
      const busy = active?.box === s.id && writing ? 'Changing it' : step?.drawn === 'working' ? 'Drawing it' : coming.includes(s.id) ? (show || ux.live.state !== 'off' ? 'Picturing it' : 'Drawing it') : ux.live.refreshing.includes(s.id) ? 'Updating' : null;
      const drawn = step ? ux.sketches[step.id] : active?.versions.findLast((v) => v.screen === s.id && v.v)?.v ?? ux.drawings?.screens[s.id]?.v;
      out[s.id] = {
        show, drawn: drawn ?? null, stale: !step && !show && !ux.edits.some((e) => e.status === 'working') && !!ux.drawings?.screens[s.id]?.stale, busy,
        empty: step ? (step.drawn === 'failed' ? 'It couldn’t be drawn. It can still be built.' : s.about || 'Not drawn yet') : 'Not drawn yet',
        broken: ux.live.broken[s.id] ?? null, note: still ? null : ux.look?.notes.find((n) => n.screen === s.id)?.text ?? null,
      };
    }
    return out;
  }, [ux, flow, added, coming, p.report, still, p.job?.building]);

  // Under a drawing of a screen: the real one instead, where the app can be run.
  const runnable = p.pictures?.state === 'available' || (p.pictures?.state === 'failed' && !!p.pictures.real);
  const real = useMemo(() => (runnable ? () => api.pictures(mapId, { real: true }) : null), [runnable, mapId]);
  const redraw = useCallback(() => void api.pictures(mapId, { real: false }).catch((e: Error) => setError(e.message)), [mapId]);
  const fail = (e: Error) => setError(e.message);
  // Opened from the flow, what is outlined on it stays.
  const onOpen = useCallback((id: string) => { setOpen(id); if (look?.at.some((l) => l.id === id && l.part)) setLook(look); }, [setOpen, look]);
  // A link keeps them where they are: on the flow the canvas goes to it, on a screen that screen is the one shown.
  const onLook = useCallback((at: Look) => {
    if (showing && !open) setOpen(null);
    else if (open && open !== at.id) setOpen(at.id);
    // Something only the screen as it is now has, while a version of it is on show: back to that.
    else if (open && showing && at.part) {
      const doc = [...document.querySelectorAll<HTMLIFrameElement>('.ux-screen .drawn iframe')].find((f) => f.style.visibility !== 'hidden')?.contentDocument;
      if (doc?.body && !findPart(doc, at.part)) setShowing(null);
    }
    setHint(null);
    setLook({ at: [at] });
  }, [open, showing, setOpen]);
  const looks = useMemo(() => ({ on: look?.at ?? [], hint }), [look, hint]);
  const marks = useMemo(() => (look?.at ?? []).flatMap((l) => (l.id === open && l.part ? [l.part] : [])), [look, open]);
  const hinted = hint && hint.id === open ? hint.part : null;
  const onMoved = useCallback(() => { moved.current = true; }, []);
  const onAway = useCallback(() => setLook(null), []);
  // From the moment it is sent: moving the canvas while it is on its way counts.
  const onSend = useCallback(() => { setLook(null); moved.current = false; }, []);
  const onSent = useCallback(() => setOn(null), []);
  const onShow = useCallback((v: Showing, built: boolean) => setOpen(v.screen, built && v.screen ? null : v), [setOpen]);
  const onMove = useCallback((screen: string, s: Spot) => void api.ux(mapId, 'step', { kind: 'move', screen, after: s.after, before: s.before }).catch(fail), [mapId]);
  const onRemove = useCallback((screen: string) => void api.ux(mapId, 'step', { kind: 'remove', screen }).catch(fail), [mapId]);

  const chat = asksInChat(p.agent);
  const screen = open && ux ? ux.planned.screens.find((s) => s.id === open) ?? null : null;
  const near = useMemo(() => {
    const planned = ux?.planned;
    if (!planned || !open) return { from: [], to: [] };
    const at = beside(planned, open);
    const all = (arrows: typeof at.to, end: 'from' | 'to') => arrows.flatMap((arrow) => { const s = planned.screens.find((x) => x.id === arrow[end]); return s ? [{ arrow, screen: s }] : []; });
    return { from: all(at.from, 'from'), to: all(at.to, 'to') };
  }, [ux?.planned, open]);
  const plannedStep = screen ? added.get(screen.id) ?? null : null;
  const working = !!ux?.edits.some((e) => e.status === 'working' || e.status === 'waiting');
  const building = !!ux?.edits.some((e) => e.kind === 'build' && (e.status === 'working' || e.status === 'waiting'));
  const lastEdit = screen ? [...(ux?.edits ?? [])].reverse().find((e) => e.box === screen.id && e.status === 'done' && beforeOf(e)) : undefined;
  const shot = screen ? cards[screen.id]?.show : null;
  const now = screen && !plannedStep ? drawings?.screens[screen.id] : undefined;
  const sketch = plannedStep ? ux?.sketches[plannedStep.id] : undefined;
  const was = beforeOf(lastEdit);
  // The same as it is now, or a picture where there are drawings now (or the other way round): nothing to compare.
  const before = was && ('capture' in was ? (shot?.kind === 'capture' && shot.capture !== was.capture ? was : null) : (!shot && now && now.v !== was.drawn ? was : null));

  // Versions: those there are to choose from on this screen, or the ones they opened from the conversation.
  const shownTurn = showing && ux ? ux.edits.find((e) => e.id === showing.turn) : undefined;
  const choice = shownTurn ? { turn: shownTurn.id, versions: shownTurn.versions.filter((v) => v.screen === showing!.screen && v.v) } : screen && ux ? offered(ux, screen.id) : null;
  const version = showing ? choice?.versions.find((v) => v.name === showing.name) ?? null : null;
  const say = (said: string) => void api.ux(mapId, 'message', { box: screen?.id ?? null, showing: version?.name, said }).catch(fail);
  const versions: Versions | null = choice && !(plannedStep && choice.versions.every((v) => v.v === sketch)) ? {
    names: choice.versions.map((v) => v.name), now: version?.name ?? null, is: screen ? (plannedStep ? 'As planned' : 'Now') : null,
    show: (name) => { setOn(null); setShowing(name === null ? null : { turn: choice.turn, name, screen: screen?.id ?? null }); },
    use: !version || chat || ux?.edits.some((e) => e.id === choice.turn && e.status === 'working') ? null
      : plannedStep ? () => void api.ux(mapId, 'take', { edit: choice.turn, name: version.name }).then(() => setShowing(null), fail)
      : () => say(`Go with “${version.name}”.`),
  } : null;
  const loose = !screen && version ? { id: '', name: version.name, about: '', kind: 'screen', branch: null } : null;

  return (
    <RealScreensContext.Provider value={real}>
    <div className="app ux">
      <header className="topbar">
        <a className="brand" href={pageUrl()}><i className="brand-mark" aria-hidden="true" />illuminate</a>
        <div className="topbar-map">
          {screen || loose ? <><button className="linklike ux-crumb" onClick={() => setOpen(null)}>{p.question}</button><span className="muted">/</span><strong>{(screen ?? loose)!.name}</strong></> : <strong className="ux-title">{p.question}</strong>}
          {ux && <LiveStatus ux={ux} busy={drawing || working} onRedraw={redraw} />}
        </div>
        {p.phase === 'ready' && <a className="pill-btn" href={pageUrl(mapId)} title="The same flow as a map, with the code behind each screen">Open as a map</a>}
        <StopButton busy={!!p.job || working} agentName={p.agent.name} onStopped={onStopped} onError={setError} />
      </header>
      <div className={`ux-body${ux && p.phase === 'ready' ? ' ux-with-side' : ''}`}>
        <main className="ux-main">
          {p.job?.asking?.[0] && <PermissionBar key={p.job.asking[0].id} mapId={mapId} ask={p.job.asking[0]} more={p.job.asking.length - 1} agent={p.agent.name} />}
          {p.phase === 'loading' && <div className="empty"><p className="muted">Loading…</p></div>}
          {p.phase === 'missing' && <div className="empty"><p>There is no design page here. <a href={pageUrl()}>See all of them</a></p></div>}
          {p.phase === 'making' && (
            <div className="empty">
              <div className="ux-making" role="status">
                <h1>Finding the screens</h1>
                <p className="muted">{p.agent.name} is reading the code to see which screens people go through here. A minute or two, then they are drawn here one after the other. The app doesn’t have to run.</p>
                <p className="small ux-progress"><i className="building-dot" aria-hidden="true" />{p.job?.progress.at(-1) ?? 'Starting'}</p>
                {p.job?.now && <NowLine now={p.job.now} />}
              </div>
            </div>
          )}
          {p.phase === 'failed' && (
            <div className="empty"><div className="ux-making"><h1>The screens couldn’t be found</h1><p>{p.error}</p><button className="btn primary" onClick={() => void api.again(mapId).catch(fail)}>Try again</button></div></div>
          )}
          {p.phase === 'ready' && ux && flow && (
            <>
              <div className="ux-flow" hidden={!!screen || !!loose}>
                <Looks.Provider value={looks}>
                  <FlowCanvas flow={flow} cards={cards} size={size} drawnAt={drawnAt} still={still || building || chat} look={look} onOpen={onOpen} onMove={onMove} onAdd={setAdding} onRemove={onRemove} onMoved={onMoved} onAway={onAway} />
                </Looks.Provider>
                {!p.job?.asking?.length && <PicturesBar mapId={mapId} pictures={p.pictures} agent={p.agent} design />}
                {adding && !chat && <ScreenForm title="Add a screen" done="Add it" onCancel={() => setAdding(null)} onSave={(name, about) => api.ux(mapId, 'step', { kind: 'add', name, about, after: adding.after, before: adding.before })} />}
              </div>
              {screen && (plannedStep ? (
                <div className="ux-screen">
                  <div className="ux-screen-scroll">
                    {versions && <Flip versions={versions} />}
                    <div className={`ux-planned${drawnAt ? ` ux-planned-${drawnAt.frame}` : ''}`}>
                      {(version?.v ?? sketch) && drawnAt
                        ? <div className={`ux-shot ux-shot-drawn ux-shot-planned ux-in-${drawnAt.frame}`}><Drawn v={(version?.v ?? sketch)!} width={drawnAt.width} height={drawnAt.height} whole label={`“${plannedStep.name}”, as it would look`} marks={marks} hint={hinted} />{plannedStep.drawn === 'working' && <span className="ux-chip ux-chip-busy ux-chip-big"><i className="building-dot" aria-hidden="true" />Drawing it again</span>}</div>
                        : <NotYet waiting={plannedStep.drawn === 'working'}>{plannedStep.drawn === 'working' ? 'Drawing it…' : 'It couldn’t be drawn. It can still be built from what you say.'}</NotYet>}
                      <ScreenForm key={plannedStep.id} title="Not built yet" name={plannedStep.name} about={plannedStep.about} done="Draw it again" onCancel={() => setOpen(null)} onSave={(name, about) => api.ux(mapId, 'describe', { step: plannedStep.id, name, about })} />
                    </div>
                  </div>
                </div>
              ) : (
                <OpenScreen
                  key={screen.id} screen={screen} show={version ? null : shot ?? null} before={before} onRedraw={redraw} versions={versions} on={on} marks={marks} hint={hinted} onPoint={setOn} onGo={setOpen}
                  drawing={drawnAt && (version || now) ? { v: version?.v ?? now!.v, at: drawnAt, version: version?.name ?? null, stale: !!now?.stale, files: now?.files ?? [], notFound: now?.notFound ?? [] } : null}
                  busy={cards[screen.id]?.busy ?? null} broken={cards[screen.id]?.broken ?? null}
                  from={near.from} to={near.to}
                />
              ))}
              {loose && drawnAt && (
                <OpenScreen
                  key={`${showing!.turn}-${loose.name}`} screen={loose} show={null} before={null} onRedraw={redraw} versions={versions} on={on} marks={marks} hint={hinted} onPoint={setOn} onGo={setOpen}
                  drawing={{ v: version!.v!, at: drawnAt, version: version!.name, stale: false, files: [], notFound: [] }} busy={null} broken={null} from={[]} to={[]}
                />
              )}
            </>
          )}
          {error && <div className="banner banner-dead ux-error" role="alert">{error}<button className="link-btn small" onClick={() => setError(null)}>Dismiss</button></div>}
        </main>
        {ux && p.phase === 'ready' && (
          <aside className="ux-side" aria-label={`What you and ${p.agent.name} say about it`}>
            {planning && !chat && !building && <PlanBar mapId={mapId} ux={ux} still={still} onStill={setStill} onError={setError} />}
            <Chat
              mapId={mapId} ux={ux} job={p.job} agent={p.agent.name} drawnAt={drawnAt} screen={screen} on={on} showing={showing}
              closed={chat ? `Nothing can be said on this page yet: it isn’t connected to a ${p.agent.name} chat.${p.agent.whyChat ? ` ${p.agent.whyChat}` : ''}` : null}
              onLook={onLook} onPoint={setHint} onShow={onShow} onClear={() => setOn(null)} onSend={onSend} onSent={onSent} onError={setError}
            />
          </aside>
        )}
      </div>
    </div>
    </RealScreensContext.Provider>
  );
}
