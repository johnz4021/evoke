// The page for working on an app's design (`/ux/<id>`): its screens, drawn from their code, in the order people go
// through them, and beside them the conversation about them (ux-chat.tsx). Two levels: the flow, where screens are
// moved, joined and taken out, and where something can be said about any place between them, and one screen, opened, where anything on it can be pointed at. On both, what the
// agent draws takes the place of what is there, to look at and choose from; so does the flow as they change it. Nobody has to run the app or switch
// to it to look; where it can be run, its real screens can take the drawings' place.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, connect, pageUrl } from './api';
import { asksInChat, updatedAgent } from './asking';
import { isLive, type Values } from './frame-talk';
import { createShared, SharedValues, useShared } from './shared';
import { DropHere } from './attach';
import { useAttach } from './use-attach';
import { NowLine } from './now-line';
import { PermissionBar } from './permission';
import { PicturesBar, RealScreensContext, waitingFor } from './pictures';
import { screenOf } from './screen';
import { StopButton } from './stop';
import { Drawn } from './drawn';
import { findPart } from './drawn-parts';
import { FlowCanvas, Looks, NotYet, type CardState, type FlowEdit } from './ux-flow';
import { beside, cardFor } from './ux-layout';
import { Tips } from './ux-tips';
import { Chat } from './ux-chat';
import { FlowMenu } from './ux-menu';
import { Flip, OpenScreen, type Versions } from './ux-screen';
import type { UxState, UxTurn } from './types';
import { looksIn, type Look } from './ux-look';
import { askedBody, askedText, firstFlow, flowsIn, flowsOffered, offered, onEvent, pick, sameFlow, sameVersion, sizeIn, START, unmarked, versionsIn, withoutGone, type Asked, type OnFlow, type Page, type Pointed, type Showing } from './ux-state';

/** What the live screens are doing, in the top bar. */
function LiveStatus({ ux, busy, onRedraw }: { ux: UxState; busy: boolean; onRedraw: () => void }) {
  const { state, text, refreshing } = ux.live;
  const old = Object.values(ux.drawings?.screens ?? {}).filter((s) => s.stale).length;
  if (old && !busy) return <span className="flow-status off">The code of {old === 1 ? 'a screen' : `${old} screens`} was changed <button className="linklike" onClick={onRedraw}>Draw {old === 1 ? 'it' : 'them'} again</button></span>;
  if (state === 'failed') return <span className="flow-status off" title={text}>The app doesn’t start right now</span>;
  if (state === 'starting') return <span className="flow-status building" role="status"><i className="building-dot" aria-hidden="true" />Starting a private copy of the app</span>;
  if (state === 'off') return null;
  if (refreshing.length) return <span className="flow-status building" role="status"><i className="building-dot" aria-hidden="true" />Updating {refreshing.length === 1 ? 'a screen' : `${refreshing.length} screens`}</span>;
  return <span className="flow-status ok" title="A private copy of the app runs with sample data. When its code changes, here or in your editor, the screens are pictured again. What its servers do isn't tried.">Up to date with the code</span>;
}

/** What to show of a screen from before its last change. */
const beforeOf = (e: UxTurn | undefined) => (e?.before ? { capture: e.before } : e?.drawnBefore ? { drawn: e.drawnBefore } : null);

/** What a new screen is called and what is on it, to say it differently. */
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

/** The flow on show: a version of it, or as it is. */
const shownFlow = (ux: UxState, way: OnFlow | null) => (way && flowsIn(ux).find((v) => sameFlow(v, way))?.flow) || ux.flow;

export function DesignPage({ mapId, onStopped }: { mapId: string; onStopped: () => void }) {
  const [p, setP] = useState<Page>(START);
  const [open, setOpenScreen] = useState<string | null>(null);
  const [showing, setShowing] = useState<Showing | null>(null);
  // The version of the flow on show; null: the flow as it is.
  const [way, setWay] = useState<OnFlow | null>(null);
  const [on, setOn] = useState<Pointed | null>(null);
  // What a reply is about, outlined where it is; the canvas goes there when `look` is another object.
  const [look, setLook] = useState<{ at: readonly Look[] } | null>(null);
  const [hint, setHint] = useState<Look | null>(null);
  const setOpen = useCallback((id: string | null, version: Showing | null = null) => { setOpenScreen(id); setShowing(version); setOn(null); setLook(null); }, []);
  // The place in the flow, or the screens picked in it, they are saying something about.
  const [asked, setAsking] = useState<Asked | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api.get(mapId).then(
      (r) => setP((was) => ({
        ...was, meta: r.meta, question: r.meta?.title ?? r.map?.question ?? r.job?.question ?? r.failure?.question ?? '', report: r.report, job: r.job, ux: r.ux ?? null, pictures: r.pictures ?? null, agent: updatedAgent(was.agent, r.agent),
        phase: r.map ? 'ready' : r.job ? 'making' : r.failure ? 'failed' : 'missing', error: r.failure?.error ?? null,
      })),
      () => setP((was) => ({ ...was, phase: 'missing' })),
    );
  }, [mapId]);
  useEffect(() => connect((e) => setP((was) => onEvent(was, e, mapId)), (on) => { if (on) load(); }, onStopped, mapId), [mapId, load, onStopped]);
  useEffect(() => { document.title = p.question ? `${p.question} · Evoke` : 'Evoke'; }, [p.question]);
  // What went wrong goes away by itself.
  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 9000);
    return () => clearTimeout(t);
  }, [error]);
  // The screen being looked at is pictured first when the code changes.
  useEffect(() => { if (p.phase === 'ready') void api.ux(mapId, 'focus', { box: open }).catch(() => {}); }, [mapId, open, p.phase]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { if (on) setOn(null); else if (asked) setAsking(null); else if (look && !open) setLook(null); else setOpen(null); } };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [asked, on, look, open, setOpen]);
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

  // Another flow on show: the place they were at may not be in it.
  useEffect(() => setAsking(null), [way]);

  // So does the flow, once a version of it is drawn, or they changed something in it; one that is built, or gone, makes room for the flow as it is.
  const seenFlows = useRef<OnFlow[] | null>(null);
  useEffect(() => {
    if (!p.ux) return;
    const all = flowsIn(p.ux);
    const fresh = all.find((v) => !!seenFlows.current && (!open || v.turn === null) && !seenFlows.current.some((s) => sameFlow(s, v)));
    seenFlows.current = all;
    if (fresh) setWay({ turn: fresh.turn, name: fresh.name });
    else setWay((was) => (was && all.some((v) => sameFlow(v, was)) ? was : firstFlow(p.ux!)));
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
    if (!fresh || asked || (!open && (showing || moved.current || fresh.flows.length))) return;
    const at = looksIn(fresh.reply!).filter((l) => (open ? l.id === open && l.part : shownFlow(p.ux!, way).screens.some((s) => s.id === l.id)));
    if (at.length) setLook({ at });
  }, [p.ux, open, showing, way, asked]);

  const ux = p.ux;
  const view = useMemo(() => (ux && way ? flowsIn(ux).find((v) => sameFlow(v, way)) ?? null : null), [ux, way]);
  const flow = view?.flow ?? ux?.flow ?? null;
  // Without what isn't in the flow any more.
  const asking = useMemo(() => {
    if (!asked || !flow) return null;
    const there = (id: string | null) => flow.screens.some((s) => s.id === id && s.mark !== 'gone');
    if ('picked' in asked) return asked.picked.every(there) ? asked : pick(null, asked.picked.filter(there), false);
    return [asked.after, asked.before].every((id) => !id || there(id)) ? asked : null;
  }, [asked, flow]);
  const coming = waitingFor(p.pictures);
  const drawings = ux?.drawings ?? null;
  // Nothing of it is in the code yet: a version of it is all there is.
  const fresh = !!ux && !ux.flow.screens.length;
  const drawn = view?.size ?? drawings;
  const drawing = p.pictures?.state === 'working';
  const drawnAt = useMemo(() => drawn && { frame: drawn.frame, width: drawn.width, height: drawn.height }, [drawn?.frame]);
  // What the frames on show share. Set in one of them, it is in the others at once, and in a version of theirs.
  const board = view ? view.board : ux?.board;
  const keep = useCallback((on: string, values: Values) => api.ux(mapId, 'set', { on, values }).then((r) => r.name ?? on), [mapId]);
  const { store, flush, takeTold } = useShared({ on: way ? `${way.turn} ${way.name}` : '', name: way?.name ?? '', values: board?.values, keep, onError: (e) => setError(e.message) });
  const canvas = useMemo(() => (flow && fresh ? unmarked(flow) : flow), [flow, fresh]);
  const cards = useMemo(() => {
    const out: Record<string, CardState> = {};
    if (!ux || !flow) return out;
    const active = ux.edits.find((e) => e.status === 'working');
    const writing = !!p.job?.building?.files.length;
    for (const s of flow.screens) {
      // Not in the app: only in the version of the flow on show.
      const fresh = view && s.mark === 'new' ? view : null;
      const show = screenOf(p.report, s.id);
      const busy = active?.box === s.id && writing ? 'Changing it' : fresh?.undrawn[s.id] === 'working' ? 'Drawing it' : coming.includes(s.id) ? (show || ux.live.state !== 'off' ? 'Picturing it' : 'Drawing it') : ux.live.refreshing.includes(s.id) ? 'Updating' : null;
      const drawn = fresh ? fresh.sketches[s.id] : active?.versions.findLast((v) => v.screen === s.id && v.v)?.v ?? ux.drawings?.screens[s.id]?.v;
      const at = sizeIn(ux, view, s.id);
      out[s.id] = {
        show, drawn: drawn ?? null, at, size: cardFor(at), stale: !fresh && !show && !ux.edits.some((e) => e.status === 'working') && !!ux.drawings?.screens[s.id]?.stale, busy,
        empty: fresh ? (fresh.undrawn[s.id] === 'failed' ? 'It couldn’t be drawn. It can still be built.' : s.about || 'Not drawn yet') : 'Not drawn yet',
        broken: ux.live.broken[s.id] ?? null,
      };
    }
    return out;
  }, [ux, flow, view, coming, p.report, p.job?.building]);

  // Under a drawing of a screen: the real one instead, where the app can be run.
  const runnable = p.pictures?.state === 'available' || (p.pictures?.state === 'failed' && !!p.pictures.real);
  const real = useMemo(() => (runnable ? () => api.pictures(mapId, { real: true }) : null), [runnable, mapId]);
  const redraw = useCallback(() => void api.pictures(mapId, { real: false }).catch((e: Error) => setError(e.message)), [mapId]);
  const fail = (e: Error) => setError(e.message);
  // Opened from the flow, what is outlined on it stays.
  const onOpen = useCallback((id: string) => { setOpen(id); if (look?.at.some((l) => l.id === id && l.part)) setLook(look); }, [setOpen, look]);
  // A link keeps them where they are: on the flow the canvas goes to it, on a screen that screen is the one shown.
  const onLook = useCallback((at: Look, ...more: Look[]) => {
    // Only in another version of the flow: that one is put on show.
    if (ux && !shownFlow(ux, way).screens.some((s) => s.id === at.id)) {
      const has = [...flowsOffered(ux, null), ...flowsIn(ux).reverse()].find((v) => v.flow.screens.some((s) => s.id === at.id));
      if (has) setWay({ turn: has.turn, name: has.name });
    }
    if (showing && !open) setOpen(null);
    else if (open && open !== at.id) setOpen(at.id);
    // Something only the screen as it is now has, while a version of it is on show: back to that.
    else if (open && showing && at.part) {
      const doc = [...document.querySelectorAll<HTMLIFrameElement>('.ux-screen .drawn iframe')].find((f) => f.style.visibility !== 'hidden')?.contentDocument;
      if (doc?.body && !findPart(doc, at.part)) setShowing(null);
    }
    setHint(null);
    setLook({ at: [at, ...more] });
  }, [ux, way, open, showing, setOpen]);
  const looks = useMemo(() => ({ on: look?.at ?? [], hint }), [look, hint]);
  const marks = useMemo(() => (look?.at ?? []).flatMap((l) => (l.id === open && l.part ? [l.part] : [])), [look, open]);
  const hinted = hint && hint.id === open ? hint.part : null;
  const onMoved = useCallback(() => { moved.current = true; }, []);
  const onAway = useCallback(() => setLook(null), []);
  // From the moment it is sent: moving the canvas while it is on its way counts.
  const onSend = useCallback(() => { setLook(null); moved.current = false; }, []);
  const onSent = useCallback(() => { setOn(null); setAsking(null); }, []);
  // What was outlined for a reply makes room for what they pick.
  const onAsk = useCallback((at: Asked | null) => { if (at && 'picked' in at) setLook(null); setAsking(at); }, []);
  const chat = asksInChat(p.agent);
  const attach = useAttach(p.phase === 'ready' && !chat, setError);
  const { sendWith } = attach;
  const onSay = useCallback((said: string) => {
    onSend();
    return flush().then((name) => sendWith((images) => api.ux(mapId, 'message', { ...(asking && askedBody(asking)), flow: name || undefined, told: takeTold(), images, said }))).catch((e: Error) => { setError(e.message); throw e; });
  }, [mapId, asking, flush, takeTold, onSend, sendWith]);
  const onShow = useCallback((v: Showing, built: boolean) => setOpen(v.screen, built && v.screen ? null : v), [setOpen]);
  const onWay = useCallback((f: OnFlow | null) => { setOpen(null); setWay(f); }, [setOpen]);
  // By hand: in the version on show when it is theirs, else in a new one of theirs, which then goes on show.
  const onEdit = useCallback((e: FlowEdit) => void flush().then((on) => api.ux(mapId, 'flow', { on: on || undefined, ...e })).catch(fail), [mapId, flush]);

  const screen = open && flow ? flow.screens.find((s) => s.id === open) ?? null : null;
  const near = useMemo(() => {
    if (!flow || !open) return { from: [], to: [] };
    const there = withoutGone(flow);
    const at = there.screens.some((s) => s.id === open) ? beside(there, open) : { from: [], to: [] };
    const all = (arrows: typeof at.to, end: 'from' | 'to') => arrows.flatMap((arrow) => { const s = there.screens.find((x) => x.id === arrow[end]); return s ? [{ arrow, screen: s }] : []; });
    return { from: all(at.from, 'from'), to: all(at.to, 'to') };
  }, [flow, open]);
  const isNew = !!view && screen?.mark === 'new';
  const working = !!ux?.edits.some((e) => e.status === 'working' || e.status === 'waiting');
  const building = !!ux?.edits.some((e) => e.go && (e.status === 'working' || e.status === 'waiting'));
  const lastEdit = screen ? [...(ux?.edits ?? [])].reverse().find((e) => e.box === screen.id && e.status === 'done' && beforeOf(e)) : undefined;
  const shot = screen ? cards[screen.id]?.show : null;
  const now = screen && !isNew ? drawings?.screens[screen.id] : undefined;
  const sketch = isNew ? view!.sketches[screen!.id] : undefined;
  const was = beforeOf(lastEdit);
  // The same as it is now, or a picture where there are drawings now (or the other way round): nothing to compare.
  const before = was && ('capture' in was ? (shot && shot.capture !== was.capture ? was : null) : (!shot && now && now.v !== was.drawn ? was : null));

  // Versions: those there are to choose from on this screen, or the ones they opened from the conversation.
  const shownTurn = showing && ux ? ux.edits.find((e) => e.id === showing.turn) : undefined;
  const choice = shownTurn ? { turn: shownTurn.id, versions: shownTurn.versions.filter((v) => v.screen === showing!.screen && v.v) } : screen && ux ? offered(ux, screen.id) : null;
  const version = showing ? choice?.versions.find((v) => v.name === showing.name) ?? null : null;
  // A version of one screen shares nothing: what they set in it goes along with the next thing they say about it.
  const setHere = useRef<Values>({});
  const alone = version?.v ?? null;
  const own = useMemo(() => { setHere.current = {}; return createShared(board?.values, (set) => { setHere.current = { ...setHere.current, ...set }; }, store.tell); }, [alone, store]);
  const carried = useCallback(async () => { const name = await flush(); return { flow: name || undefined, told: takeTold(), ...(alone && Object.keys(setHere.current).length ? { set: setHere.current } : {}) }; }, [flush, takeTold, alone]);
  const say = (said: string) => void carried().then((c) => api.ux(mapId, 'message', { box: screen?.id ?? null, showing: version?.name, ...c, said })).catch(fail);
  const versions: Versions | null = choice && !(isNew && choice.versions.every((v) => v.v === sketch)) ? {
    names: choice.versions.map((v) => v.name), now: version?.name ?? null, is: screen ? (isNew ? 'As it is drawn' : 'Now') : null,
    show: (name) => { setOn(null); setShowing(name === null ? null : { turn: choice.turn, name, screen: screen?.id ?? null }); },
    use: !version || chat || ux?.edits.some((e) => e.id === choice.turn && e.status === 'working') ? null
      : isNew ? () => void api.ux(mapId, 'take', { edit: choice.turn, name: version.name, flow: view!.name }).then(() => setShowing(null), fail)
      : () => say(`Go with “${version.name}”.`),
  } : null;
  const flows = ux ? flowsOffered(ux, way) : [];
  const ways: Versions | null = flows.length ? {
    names: flows.map((v) => v.name), now: view?.name ?? null, is: fresh ? null : 'Now',
    show: (name) => { const v = flows.find((f) => f.name === name); setWay(v ? { turn: v.turn, name: v.name } : null); },
    use: !view || chat || building || ux?.edits.some((e) => e.id === way?.turn && e.status === 'working') ? null : () => void flush().then((name) => api.ux(mapId, 'message', { flow: name || view.name, go: true, told: takeTold(), said: `Go with “${name || view.name}”.` })).catch(fail),
    discard: view && way?.turn === null && !building && !chat ? () => void api.ux(mapId, 'discard', { flow: view.name }).catch(fail) : null,
  } : null;
  // In what the open one is drawn; its versions can be in something else.
  const openAt = version?.size ?? (screen && ux ? sizeIn(ux, view, screen.id) : null) ?? drawnAt;
  const newV = isNew ? version?.v ?? sketch : undefined;
  const loose = !screen && version ? { id: '', name: version.name, about: '', kind: 'screen', branch: null } : null;

  return (
    <RealScreensContext.Provider value={real}>
    <div className="app ux">
      <header className="topbar">
        <a className="brand" href={pageUrl()}><i className="brand-mark" aria-hidden="true" />Evoke</a>
        <div className="topbar-flow">
          {screen || loose ? <><button className="linklike ux-crumb" onClick={() => setOpen(null)}>{p.question}</button><span className="muted">/</span><strong>{(screen ?? loose)!.name}</strong></> : <FlowMenu mapId={mapId} title={p.question} />}
          {fresh && !!flows.length && <span className="flow-status" title="These screens are only drawn. Go with a version to have it built.">Not built yet</span>}
          {ux && <LiveStatus ux={ux} busy={drawing || working} onRedraw={redraw} />}
        </div>
        <StopButton busy={!!p.job || working} agentName={p.agent.name} onStopped={onStopped} onError={setError} />
      </header>
      <div className={`ux-body${ux && p.phase === 'ready' ? ' ux-with-side' : ''}`}>
        <main className="ux-main">
          {p.job?.asking?.[0] && <PermissionBar key={p.job.asking[0].id} mapId={mapId} ask={p.job.asking[0]} more={p.job.asking.length - 1} agent={p.agent.name} />}
          {p.phase === 'loading' && <div className="empty"><p className="muted">Loading…</p></div>}
          {p.phase === 'missing' && <div className="empty"><p>There is no flow here. <a href={pageUrl()}>See all of them</a></p></div>}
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
          {p.phase === 'ready' && ux && flow && canvas && (
            <>
              <div className="ux-flow" hidden={!!screen || !!loose}>
                <SharedValues.Provider value={store}><Looks.Provider value={looks}>
                  <FlowCanvas flow={canvas} cards={cards} at={board?.at} still={building || chat} mute={chat} look={look} asking={asking} onAsk={onAsk} onSay={onSay} attach={attach} onOpen={onOpen} onEdit={onEdit} onMoved={onMoved} onAway={onAway} />
                </Looks.Provider></SharedValues.Provider>
                {!flow.screens.length && <div className="empty ux-blank" role="status"><p className="muted">{working ? `${p.agent.name} is on it. What it draws appears here.` : 'Nothing is drawn here yet.'}</p></div>}
                {ways && <Flip versions={ways} of="the flow" />}
                {!p.job?.asking?.length && <PicturesBar mapId={mapId} pictures={p.pictures} agent={p.agent} />}
                {!chat && flow.screens.length > 0 && <Tips uses={Object.values(cards).some((c) => !!c.drawn && isLive(c.drawn))} done={!!asked && 'picked' in asked} away={!!asking} />}
              </div>
              <SharedValues.Provider value={alone ? own : store}>
              {screen && newV && openAt && (openAt.frame === 'plain' || isLive(newV)) ? (
                // Not a screen to describe but something to look at closely, or to use.
                <OpenScreen
                  key={screen.id} screen={screen} show={null} before={null} onRedraw={redraw} versions={versions} on={on} marks={marks} hint={hinted} onPoint={setOn} onGo={setOpen}
                  drawing={{ v: newV, at: openAt, version: version?.name ?? null, stale: false, files: [], notFound: [], planned: true }}
                  busy={view!.undrawn[screen.id] === 'working' ? 'Drawing it again' : null} broken={null} from={near.from} to={near.to}
                />
              ) : screen && (isNew ? (
                <div className="ux-screen">
                  <div className="ux-screen-scroll">
                    {versions && <Flip versions={versions} />}
                    <div className={`ux-planned${drawnAt ? ` ux-planned-${drawnAt.frame}` : ''}`}>
                      {newV && openAt
                        ? <div className={`ux-shot ux-shot-drawn ux-shot-planned ux-in-${openAt.frame}`}><Drawn v={newV} width={openAt.width} height={openAt.height} whole label={`“${screen.name}”, as it would look`} marks={marks} hint={hinted} />{view!.undrawn[screen.id] === 'working' && <span className="ux-chip ux-chip-busy ux-chip-big"><i className="building-dot" aria-hidden="true" />Drawing it again</span>}</div>
                        : <NotYet waiting={view!.undrawn[screen.id] === 'working'}>{view!.undrawn[screen.id] === 'working' ? 'Drawing it…' : view!.undrawn[screen.id] ? 'It couldn’t be drawn. It can still be built from what you say.' : 'Not drawn yet'}</NotYet>}
                      <ScreenForm key={`${view!.name} ${screen.id}`} title="Not built yet" name={screen.name} about={screen.about} done={sketch ? 'Draw it again' : 'Draw it'} onCancel={() => setOpen(null)} onSave={(name, about) => api.ux(mapId, 'describe', { flow: view!.name, screen: screen.id, name, about })} />
                    </div>
                  </div>
                </div>
              ) : (
                <OpenScreen
                  key={screen.id} screen={screen} show={version ? null : shot ?? null} before={before} onRedraw={redraw} versions={versions} on={on} marks={marks} hint={hinted} onPoint={setOn} onGo={setOpen}
                  drawing={openAt && (version || now) ? { v: version?.v ?? now!.v, at: openAt, version: version?.name ?? null, stale: !!now?.stale, files: now?.files ?? [], notFound: now?.notFound ?? [] } : null}
                  busy={cards[screen.id]?.busy ?? null} broken={cards[screen.id]?.broken ?? null}
                  from={near.from} to={near.to}
                />
              ))}
              {loose && openAt && (
                <OpenScreen
                  key={`${showing!.turn}-${loose.name}`} screen={loose} show={null} before={null} onRedraw={redraw} versions={versions} on={on} marks={marks} hint={hinted} onPoint={setOn} onGo={setOpen}
                  drawing={{ v: version!.v!, at: openAt, version: version!.name, stale: false, files: [], notFound: [] }} busy={null} broken={null} from={[]} to={[]}
                />
              )}
              </SharedValues.Provider>
            </>
          )}
          {error && <div className="banner banner-dead ux-error" role="alert">{error}<button className="link-btn small" onClick={() => setError(null)}>Dismiss</button></div>}
        </main>
        {ux && p.phase === 'ready' && (
          <aside className="ux-side" aria-label={`What you and ${p.agent.name} say about it`}>
            <Chat
              mapId={mapId} ux={ux} job={p.job} agent={p.agent.name} drawnAt={drawnAt} carried={carried} screen={screen} on={on} showing={showing} way={way} asked={!screen && !loose && asking && flow ? { text: askedText(asking, flow), body: askedBody(asking) } : null}
              closed={chat ? `Nothing can be said on this page yet: it isn’t connected to a ${p.agent.name} chat.${p.agent.whyChat ? ` ${p.agent.whyChat}` : ''}` : null}
              attach={attach} onLook={onLook} onPoint={setHint} onShow={onShow} onWay={onWay} onClear={() => setOn(null)} onSend={onSend} onSent={onSent} onError={setError}
            />
          </aside>
        )}
      </div>
      <DropHere attach={attach} />
    </div>
    </RealScreensContext.Provider>
  );
}
