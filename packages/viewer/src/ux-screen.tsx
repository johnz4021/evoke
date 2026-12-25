// One screen of a design page, opened: its drawing (or the running app's picture), with everything on it that can be pointed at.
// Point at a button, a heading, a price; click it and say what should change. The drawing changes first, then the code. Under the picture, where people go from here.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, screenUrl, type ScreenParts } from './api';
import { Drawn, type Measured } from './drawn';
import type { Part } from './drawn-parts';
import { RealScreenLink } from './pictures';
import type { Size } from './ux-flow';
import { bySize } from './ux-layout';
import type { FlowArrow, FlowScreen, ScreenShow } from './types';

export type Pointed = { tag: string; text: string };
const WORDS: Record<string, string> = { a: 'link', button: 'button', input: 'field', textarea: 'field', select: 'field', img: 'picture', h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', label: 'label', part: 'part with' };
export const kindOf = (tag: string) => WORDS[tag] ?? 'text';

/** Where they say what should change. */
export function Ask({ on, name, busy, onSend, onCancel }: { on: Pointed | null; name: string; busy: boolean; onSend: (said: string) => Promise<unknown>; onCancel?: () => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (on) box.current?.focus({ preventScroll: true }); }, [on]);
  const send = () => {
    if (!text.trim()) return;
    setError(null);
    onSend(text.trim()).then(() => { setText(''); if (box.current) box.current.style.height = 'auto'; }, (e: Error) => setError(e.message));
  };
  return (
    <form className="ux-ask" onSubmit={(e) => { e.preventDefault(); send(); }}>
      {on && <p className="ux-ask-on"><span>The {kindOf(on.tag)} <strong>{on.text.length > 48 ? `${on.text.slice(0, 48)}…` : on.text}</strong></span>{onCancel && <button type="button" className="link-btn small" onClick={onCancel}>Never mind</button>}</p>}
      <div className="ux-ask-row">
        <textarea
          ref={box} rows={1} value={text} aria-label={on ? `What should change about ${on.text}` : `What should change on ${name}`}
          placeholder={on ? 'Make this say…' : 'Click something on the screen, or say what should change'}
          onChange={(e) => { setText(e.target.value); e.target.style.height = 'auto'; e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`; }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
            if (e.key === 'Escape' && onCancel) { e.stopPropagation(); onCancel(); }
          }}
        />
        <button className="btn primary" disabled={!text.trim()}>{busy ? 'Do next' : 'Change it'}</button>
      </div>
      {error && <p className="warn small" role="alert">{error}</p>}
    </form>
  );
}

/** A picture and its parts, shown together once both are here, so the outlines never belong to another picture. */
function useParts(capture: string | null): (ScreenParts & { url: string }) | null {
  const [parts, setParts] = useState<(ScreenParts & { url: string }) | null>(null);
  useEffect(() => {
    if (!capture) return setParts(null);
    let gone = false;
    const url = screenUrl({ kind: 'capture', capture });
    const picture = new Image();
    picture.src = url;
    void Promise.all([api.parts(capture), picture.decode().catch(() => {})]).then(([p]) => { if (!gone) setParts({ ...p, url }); }, () => {});
    return () => { gone = true; };
  }, [capture]);
  return parts;
}

/** What a screen is shown as: the running app's picture, or a drawing. Its parts are in the picture's own pixels. */
type Shown = { id: string; width: number; height: number; elements: Part[] };

export function OpenScreen({ screen, show, drawing, before, busy, working, broken, next, onGo, onSend, onRedraw }: {
  screen: FlowScreen;
  show: ScreenShow | null;
  drawing: { v: string; at: Size; /** The change being made, drawn before it is built. */ draft: boolean; stale: boolean; files: readonly string[]; notFound: readonly string[]; /** A planned screen's: nothing to change yet. */ planned?: boolean } | null;
  /** The picture, or the drawing, from before the last change to it. */
  before: { capture: string } | { drawn: string } | null;
  /** What is happening to it, in words. */
  busy: string | null;
  /** Something is being changed already, so what is asked now waits its turn. */
  working: boolean;
  broken: string | null;
  next: { arrow: FlowArrow; to: FlowScreen }[];
  onGo: (id: string) => void;
  onSend: (on: Pointed | null, said: string) => Promise<unknown>;
  onRedraw: () => void;
}) {
  const parts = useParts(show?.kind === 'capture' ? show.capture : null);
  const [measured, setMeasured] = useState<({ v: string } & Measured) | null>(null);
  const onMeasured = useCallback((v: string, m: Measured) => setMeasured({ v, ...m }), []);
  const [picked, setPicked] = useState<number | null>(null);
  const [past, setPast] = useState(false);
  const pop = useRef<HTMLDivElement>(null);
  const at = drawing?.at;
  const drawnNow = past && before && 'drawn' in before ? before.drawn : drawing?.v;
  const shown: Shown | null = show ? parts : at && drawnNow ? { id: drawnNow, width: at.width, height: measured?.height ?? at.height, elements: measured?.v === drawnNow ? measured.parts : [] } : null;
  // Another picture: what was picked may have moved or gone.
  useEffect(() => { setPicked(null); }, [shown?.id, screen.id]);
  useEffect(() => { setPast(false); }, [parts?.id, drawing?.v, screen.id]);
  const list = shown ? bySize(shown.elements) : [];
  const on = picked === null ? null : list[picked] ?? null;
  useEffect(() => { if (on) pop.current?.scrollIntoView({ block: 'nearest' }); }, [on]);
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setPicked(null); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [on]);
  const pct = (n: number, of: number) => `${(n / of) * 100}%`;
  // Beside a narrow screen there is room for the box; on a wide one it goes under (or over) what was clicked.
  const narrow = !show && (at?.frame === 'phone' || at?.frame === 'tablet');
  const place = !on || !shown ? {} : narrow
    ? { left: 'calc(100% + 18px)', ...(on.y + on.h / 2 > shown.height * 0.6 ? { bottom: pct(shown.height - on.y - on.h, shown.height) } : { top: pct(on.y, shown.height) }) }
    : { left: `clamp(0px, calc(${pct(on.x + on.w / 2, shown.width)} - 190px), calc(100% - 380px))`, ...(on.y + on.h > shown.height - 150 && on.y > 150 ? { bottom: `calc(${pct(shown.height - on.y, shown.height)} + 10px)` } : { top: `calc(${pct(on.y + on.h, shown.height)} + 10px)` }) };
  return (
    <div className="ux-screen">
      <div className="ux-screen-scroll">
        {broken && !busy && <p className="ux-broken" role="status">This is how it looked last. It can’t be opened right now: {broken}</p>}
        {shown ? (
          <div className={`ux-shot${show ? '' : ` ux-shot-drawn ux-in-${at!.frame}`}${drawing?.planned ? ' ux-shot-planned' : ''}`} style={show ? { aspectRatio: `${shown.width} / ${shown.height}` } : undefined}>
            {show && parts
              ? <img src={past && before && 'capture' in before ? screenUrl({ kind: 'capture', capture: before.capture }) : parts.url} alt={`The screen “${screen.name}”`} draggable={false} className={past ? 'ux-past' : undefined} />
              : <Drawn v={drawnNow!} width={at!.width} height={at!.height} whole label={`The screen “${screen.name}”, drawn from the code`} onMeasured={onMeasured} />}
            {!past && !drawing?.planned && list.map((e, i) => (
              <button
                key={`${e.x}-${e.y}-${e.w}-${i}`} className={`ux-part${picked === i ? ' on' : ''}`} aria-label={`${kindOf(e.tag)}: ${e.text}`} aria-pressed={picked === i}
                style={{ left: pct(e.x, shown.width), top: pct(e.y, shown.height), width: pct(e.w, shown.width), height: pct(Math.min(e.h, shown.height - e.y), shown.height) }}
                onClick={() => setPicked(picked === i ? null : i)}
              />
            ))}
            {on && (
              <div ref={pop} className="ux-pop" style={place}>
                <Ask on={{ tag: on.tag, text: on.text }} name={screen.name} busy={working} onCancel={() => setPicked(null)} onSend={(said) => onSend({ tag: on.tag, text: on.text }, said).then(() => setPicked(null))} />
                {on.sample && <p className="muted small">Sample text: the app fills this in.</p>}
              </div>
            )}
            {busy && <span className="ux-chip ux-chip-busy ux-chip-big"><i className="building-dot" aria-hidden="true" />{busy}</span>}
          </div>
        ) : <div className="ux-shot ux-empty ux-wait"><span className="muted">{show ? 'Opening the screen…' : busy ?? 'This screen isn’t drawn yet.'}</span></div>}
        {drawing && !drawing.planned && !show && <DrawnFrom drawing={drawing} busy={!!busy} onRedraw={onRedraw} />}
        <nav className="ux-next" aria-label="Where people go from here">
          {before && shown && !busy && <button className="btn" aria-pressed={past} onClick={() => setPast(!past)}>{past ? 'Show it now' : 'Show it before'}</button>}
          {next.map(({ arrow, to }) => <button key={arrow.id} className="btn" onClick={() => onGo(to.id)}><span className="muted">{arrow.label} →</span> {to.name}</button>)}
        </nav>
      </div>
      {!on && !drawing?.planned && <div className="ux-dock"><Ask on={null} name={screen.name} busy={working} onSend={(said) => onSend(null, said)} /></div>}
    </div>
  );
}

const nameOf = (file: string) => file.split('/').at(-1) ?? file;
/** Under a drawing: what it is, what in it isn't the app's, and the running app instead, where that can be had. */
function DrawnFrom({ drawing: d, busy, onRedraw }: { drawing: { draft: boolean; stale: boolean; files: readonly string[]; notFound: readonly string[] }; busy: boolean; onRedraw: () => void }) {
  if (d.draft) return <p className="ux-from muted small">How it will look. It is being built in the code now.</p>;
  return (
    <div className="ux-from muted small">
      {d.stale && !busy
        ? <p>The code of this screen was changed since it was drawn. <button className="linklike" onClick={onRedraw}>Draw it again</button></p>
        : <p>Drawn from <span title={d.files.join('\n')}>{d.files[0] ? nameOf(d.files[0]) : 'the code'}{d.files.length > 1 ? ` and ${d.files.length - 1} more` : ''}</span>, not a screenshot. Names, dates and numbers can be made up.<RealScreenLink /></p>}
      {d.notFound.length > 0 && <p>Not found in the code: {d.notFound.slice(0, 4).map((t) => `“${t}”`).join(', ')}{d.notFound.length > 4 ? ` and ${d.notFound.length - 4} more` : ''}</p>}
    </div>
  );
}
