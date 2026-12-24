// One screen of a design page, opened: its real picture, as big as fits, with everything on it that can be pointed at.
// Point at a button, a heading, a price; click it and say what should change. It is built straight away, and the picture
// changes when it is. Under the picture, where people go from here.
import { useEffect, useRef, useState } from 'react';
import { api, screenUrl, type ScreenParts } from './api';
import { ScreenView } from './screen';
import { bySize } from './ux-layout';
import type { FlowArrow, FlowScreen, ScreenShow } from './types';

export type Pointed = { tag: string; text: string };
const WORDS: Record<string, string> = { a: 'link', button: 'button', input: 'field', textarea: 'field', select: 'field', img: 'picture', h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', label: 'label' };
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

export function OpenScreen({ screen, show, before, busy, working, broken, next, onGo, onSend }: {
  screen: FlowScreen;
  show: ScreenShow | null;
  /** The picture from before the last change to it. */
  before: string | null;
  /** What is happening to it, in words. */
  busy: string | null;
  /** Something is being changed already, so what is asked now waits its turn. */
  working: boolean;
  broken: string | null;
  next: { arrow: FlowArrow; to: FlowScreen }[];
  onGo: (id: string) => void;
  onSend: (on: Pointed | null, said: string) => Promise<unknown>;
}) {
  const parts = useParts(show?.kind === 'capture' ? show.capture : null);
  const [picked, setPicked] = useState<number | null>(null);
  const [past, setPast] = useState(false);
  const pop = useRef<HTMLDivElement>(null);
  // Another picture: what was picked may have moved or gone.
  useEffect(() => { setPicked(null); setPast(false); }, [parts?.id, screen.id]);
  const list = parts ? bySize(parts.elements) : [];
  const on = picked === null ? null : list[picked] ?? null;
  useEffect(() => { if (on) pop.current?.scrollIntoView({ block: 'nearest' }); }, [on]);
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setPicked(null); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [on]);
  const pct = (n: number, of: number) => `${(n / of) * 100}%`;
  return (
    <div className="ux-screen">
      <div className="ux-screen-scroll">
        {broken && !busy && <p className="ux-broken" role="status">This is how it looked last. It can’t be opened right now: {broken}</p>}
        {parts ? (
          <div className="ux-shot" style={{ aspectRatio: `${parts.width} / ${parts.height}` }}>
            <img src={past && before ? screenUrl({ kind: 'capture', capture: before }) : parts.url} alt={`The screen “${screen.name}”`} draggable={false} className={past ? 'ux-past' : undefined} />
            {!past && list.map((e, i) => (
              <button
                key={`${e.x}-${e.y}-${e.w}-${i}`} className={`ux-part${picked === i ? ' on' : ''}`} aria-label={`${kindOf(e.tag)}: ${e.text}`} aria-pressed={picked === i}
                style={{ left: pct(e.x, parts.width), top: pct(e.y, parts.height), width: pct(e.w, parts.width), height: pct(Math.min(e.h, parts.height - e.y), parts.height) }}
                onClick={() => setPicked(picked === i ? null : i)}
              />
            ))}
            {on && (
              <div ref={pop} className="ux-pop" style={{ left: `clamp(0px, calc(${pct(on.x + on.w / 2, parts.width)} - 190px), calc(100% - 380px))`, ...(on.y + on.h > parts.height - 150 && on.y > 150 ? { bottom: `calc(${pct(parts.height - on.y, parts.height)} + 10px)` } : { top: `calc(${pct(on.y + on.h, parts.height)} + 10px)` }) }}>
                <Ask on={{ tag: on.tag, text: on.text }} name={screen.name} busy={working} onCancel={() => setPicked(null)} onSend={(said) => onSend({ tag: on.tag, text: on.text }, said).then(() => setPicked(null))} />
              </div>
            )}
            {busy && <span className="ux-chip ux-chip-busy ux-chip-big"><i className="building-dot" aria-hidden="true" />{busy}</span>}
          </div>
        ) : show && show.kind !== 'capture' ? <div className="ux-plain"><ScreenView show={show} name={screen.name} /></div>
          : <div className="ux-shot ux-empty ux-wait"><span className="muted">{show ? 'Opening the screen…' : 'There is no picture of this screen yet.'}</span></div>}
        <nav className="ux-next" aria-label="Where people go from here">
          {before && parts && <button className="btn" aria-pressed={past} onClick={() => setPast(!past)}>{past ? 'Show it now' : 'Show it before'}</button>}
          {next.map(({ arrow, to }) => <button key={arrow.id} className="btn" onClick={() => onGo(to.id)}><span className="muted">{arrow.label} →</span> {to.name}</button>)}
        </nav>
      </div>
      {!on && <div className="ux-dock"><Ask on={null} name={screen.name} busy={working} onSend={(said) => onSend(null, said)} /></div>}
    </div>
  );
}
