// One screen of a design page, opened: its drawing (or the running app's picture), with everything on it that can be
// pointed at. Clicking a button, a heading or a price says what the next message is about (ux-chat.tsx). Where the agent
// drew versions of it, they are flipped between here, in the screen's own place. Beside it, as on the flow: where people come from on its left, where they go on its right.
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { api, screenUrl, type ScreenParts } from './api';
import { Drawn, type Measured } from './drawn';
import type { Part } from './drawn-parts';
import { isLive } from './frame-talk';
import { RealScreenLink } from './pictures';
import type { Shot } from './screen';
import type { Size } from './ux-flow';
import { bySize } from './ux-layout';
import { bestMatch } from './ux-look';
import type { Pointed } from './ux-state';
import type { FlowArrow, FlowScreen } from './types';

const WORDS: Record<string, string> = { a: 'link', button: 'button', input: 'field', textarea: 'field', select: 'field', img: 'picture', h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', label: 'label', part: 'part with', named: 'part' };
export const kindOf = (tag: string) => WORDS[tag] ?? 'text';

/** A picture and its parts, shown together once both are here, so the outlines never belong to another picture. */
function useParts(capture: string | null): (ScreenParts & { url: string }) | null {
  const [parts, setParts] = useState<(ScreenParts & { url: string }) | null>(null);
  useEffect(() => {
    if (!capture) return setParts(null);
    let gone = false;
    const url = screenUrl(capture);
    const picture = new Image();
    picture.src = url;
    void Promise.all([api.parts(capture), picture.decode().catch(() => {})]).then(([p]) => { if (!gone) setParts({ ...p, url }); }, () => {});
    return () => { gone = true; };
  }, [capture]);
  return parts;
}

/** What a screen is shown as: the running app's picture, or a drawing. Its parts are in the picture's own pixels. */
type Shown = { id: string; width: number; height: number; elements: Part[] };

/** What there is to flip between, and which is on show (null: the screen as it is, which goes by `is`). `use` settles on that one. */
export type Versions = { names: string[]; now: string | null; is: string | null; show: (name: string | null) => void; use: (() => void) | null; /** Throws the one on show away: only their own. */ discard?: (() => void) | null };
export function Flip({ versions: v, of = 'this screen' }: { versions: Versions; of?: string }) {
  return (
    <div className="ux-flip">
      <div role="group" aria-label={`Versions of ${of}`}>
        {v.is && <button aria-pressed={v.now === null} onClick={() => v.show(null)}>{v.is}</button>}
        {v.names.map((n) => <button key={n} aria-pressed={v.now === n} onClick={() => v.show(n)}>{n}</button>)}
      </div>
      {v.use && v.now !== null && <button className="btn primary" onClick={v.use}>Go with this one</button>}
      {v.discard && v.now !== null && <button className="link-btn small" onClick={v.discard}>Throw it away</button>}
    </div>
  );
}

export type Beside = { arrow: FlowArrow; screen: FlowScreen };
function BesideScreens({ side, screens, onGo }: { side: 'from' | 'to'; screens: Beside[]; onGo: (id: string) => void }) {
  if (!screens.length) return null;
  return (
    <nav className={`ux-beside ux-beside-${side}`} aria-label={side === 'from' ? 'Where people come from' : 'Where people go from here'}>
      {screens.map(({ arrow, screen }) => (
        <button key={arrow.id} onClick={() => onGo(screen.id)} title={side === 'from' ? `${screen.name}: ${arrow.label}` : undefined}>
          {side === 'to' && arrow.label && <span className="muted">{arrow.label}</span>}
          <strong>{side === 'from' && <i aria-hidden="true">←</i>}<span>{screen.name}</span>{side === 'to' && <i aria-hidden="true">→</i>}</strong>
        </button>
      ))}
    </nav>
  );
}

export function OpenScreen({ screen, show, drawing, versions, before, busy, broken, from, to, on, marks, hint, onPoint, onGo, onRedraw }: {
  screen: FlowScreen;
  show: Shot | null;
  drawing: { v: string; at: Size; /** The version it is, not in the code. */ version: string | null; stale: boolean; files: readonly string[]; notFound: readonly string[]; /** A screen that isn't built yet. */ planned?: boolean } | null;
  versions: Versions | null;
  /** The picture, or the drawing, from before the last change to it. */
  before: { capture: string } | { drawn: string } | null;
  /** What is happening to it, in words. */
  busy: string | null;
  broken: string | null;
  /** The screens beside it, with the arrow that joins them. */
  from: Beside[];
  to: Beside[];
  onGo: (id: string) => void;
  on: Pointed | null;
  /** What on it a reply is about, and what the link they point at names: outlined. */
  marks: readonly string[];
  hint: string | null;
  onPoint: (on: Pointed | null) => void;
  onRedraw: () => void;
}) {
  const parts = useParts(show?.capture ?? null);
  const [measured, setMeasured] = useState<({ v: string } & Measured) | null>(null);
  const onMeasured = useCallback((v: string, m: Measured) => setMeasured({ v, ...m }), []);
  const [past, setPast] = useState(false);
  // One with a script is there to be operated; its parts are pointed at when they ask for that.
  const [pointing, setPointing] = useState(false);
  const at = drawing?.at;
  const drawnNow = past && !drawing?.version && before && 'drawn' in before ? before.drawn : drawing?.v;
  const live = !show && !!drawnNow && isLive(drawnNow);
  const parted = !live || pointing;
  const shown: Shown | null = show ? parts : at && drawnNow ? { id: drawnNow, width: at.width, height: measured?.height ?? at.height, elements: measured?.v === drawnNow ? measured.parts : [] } : null;
  useEffect(() => { setPast(false); }, [parts?.id, drawing?.v, screen.id]);
  useEffect(() => { if (!pointing && live) onPoint(null); }, [pointing, live, onPoint]);
  const list = shown ? bySize(shown.elements) : [];
  const picked = on && list[on.i]?.text === on.text ? on.i : null;
  const pct = (n: number, of: number) => `${(n / of) * 100}%`;
  return (
    <div className={`ux-screen ux-open-${show ? 'picture' : at?.frame ?? 'picture'}${from.length + to.length ? ' ux-has-beside' : ''}`} style={{ '--own-width': `${at?.width ?? 560}px` } as CSSProperties}>
      <BesideScreens side="from" screens={from} onGo={onGo} />
      <BesideScreens side="to" screens={to} onGo={onGo} />
      <div className="ux-screen-scroll">
        {versions && <Flip versions={versions} />}
        {live && (
          <div className="ux-mode" role="group" aria-label="What a click in it does">
            <button aria-pressed={!pointing} onClick={() => setPointing(false)}>Use it</button>
            <button aria-pressed={pointing} onClick={() => setPointing(true)}>Point at something</button>
          </div>
        )}
        {broken && !busy && <p className="ux-broken" role="status">This is how it looked last. It can’t be opened right now: {broken}</p>}
        {shown ? (
          <div className={`ux-shot${show ? '' : ` ux-shot-drawn ux-in-${at!.frame}`}${drawing?.planned || drawing?.version ? ' ux-shot-planned' : ''}${pointing ? ' ux-pointing' : ''}`} style={show ? { aspectRatio: `${shown.width} / ${shown.height}` } : undefined}>
            {show && parts
              ? <img src={past && before && 'capture' in before ? screenUrl(before.capture) : parts.url} alt={`The screen “${screen.name}”`} draggable={false} className={past ? 'ux-past' : undefined} />
              : <Drawn v={drawnNow!} width={at!.width} height={at!.height} whole operate={!pointing} label={screen.name} onMeasured={onMeasured} marks={marks} hint={hint} />}
            {show && !past && [...marks, ...(hint ? [hint] : [])].flatMap((m) => list[bestMatch(list.map((e) => e.text), m)] ?? []).map((r, i) => <span key={i} className="ux-mark" style={{ left: pct(r.x, shown.width), top: pct(r.y, shown.height), width: pct(r.w, shown.width), height: pct(r.h, shown.height) }} />)}
            {!past && parted && list.map((e, i) => (
              <button
                key={`${e.x}-${e.y}-${e.w}-${i}`} className={`ux-part${picked === i ? ' on' : ''}`} aria-label={`${kindOf(e.tag)}: ${e.text}`} aria-pressed={picked === i}
                style={{ left: pct(e.x, shown.width), top: pct(e.y, shown.height), width: pct(e.w, shown.width), height: pct(Math.min(e.h, shown.height - e.y), shown.height) }}
                onClick={() => onPoint(picked === i ? null : { tag: e.tag, text: e.text, i, ...(e.sample ? { sample: true } : {}) })}
              />
            ))}
            {busy && <span className="ux-chip ux-chip-busy ux-chip-big"><i className="building-dot" aria-hidden="true" />{busy}</span>}
          </div>
        ) : <div className="ux-shot ux-empty ux-wait"><span className="muted">{show ? 'Opening the screen…' : busy ?? 'This screen isn’t drawn yet.'}</span></div>}
        {drawing && !drawing.planned && !show && <DrawnFrom drawing={drawing} plain={at?.frame === 'plain'} busy={!!busy} onRedraw={onRedraw} />}
        {before && shown && !busy && !drawing?.version && <button className="btn" aria-pressed={past} onClick={() => setPast(!past)}>{past ? 'Show it now' : 'Show it before'}</button>}
      </div>
    </div>
  );
}

const nameOf = (file: string) => file.split('/').at(-1) ?? file;
/** Under a drawing: what it is, what in it isn't the app's, and the running app instead, where that can be had. */
function DrawnFrom({ drawing: d, plain, busy, onRedraw }: { /** Not a screen of an app, so nobody takes it for a picture of one. */ plain: boolean; drawing: { version: string | null; stale: boolean; files: readonly string[]; notFound: readonly string[] }; busy: boolean; onRedraw: () => void }) {
  if (d.version) return <p className="ux-from muted small">A drawing of how it could be. The code hasn’t been changed to it.</p>;
  // Nothing to say about one that isn't from any file.
  if (!d.files.length && !d.stale) return null;
  return (
    <div className="ux-from muted small">
      {d.stale && !busy
        ? <p>The code of this screen was changed since it was drawn. <button className="linklike" onClick={onRedraw}>Draw it again</button></p>
        : <p>Drawn from <span title={d.files.join('\n')}>{d.files[0] ? nameOf(d.files[0]) : 'the code'}{d.files.length > 1 ? ` and ${d.files.length - 1} more` : ''}</span>{plain ? '.' : ', not a screenshot. Names, dates and numbers can be made up.'}{!plain && <RealScreenLink />}</p>}
      {d.notFound.length > 0 && <p>Not found in the code: {d.notFound.slice(0, 4).map((t) => `“${t}”`).join(', ')}{d.notFound.length > 4 ? ` and ${d.notFound.length - 4} more` : ''}</p>}
    </div>
  );
}
