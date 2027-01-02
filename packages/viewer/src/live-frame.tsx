// A drawing that has a script (frame.ts runs inside it). It may run, so its frame has no origin: this page can't look into
// it, and it can't reach this page. All that passes is what frame-talk.ts says, and only from the window it was made with.
import { useContext, useEffect, useRef, useState } from 'react';
import { drawingSource } from './api';
import type { Part } from './drawn-parts';
import type { FromFrame, ToFrame, Values } from './frame-talk';
import { SharedValues } from './shared';
import type { Rect } from './ux-look';

export type LiveSize = { height: number; found: Rect[]; parts: Part[] };
/** Longest it is waited for before it is shown as it is. */
const LATE_MS = 4000;

/** A turn of the wheel inside a frame, as if it had been over the page: it moves the canvas, or scrolls the opened frame. */
function wheelOn(el: HTMLElement, m: Extract<FromFrame, { type: 'wheel' }>, scale: number) {
  const scroll = el.closest<HTMLElement>('.ux-screen-scroll');
  if (scroll) return scroll.scrollBy(m.dx, m.dy);
  const r = el.getBoundingClientRect();
  el.dispatchEvent(new WheelEvent('wheel', { deltaX: m.dx, deltaY: m.dy, clientX: r.left + m.x * scale, clientY: r.top + m.y * scale, ctrlKey: m.pinch, bubbles: true, cancelable: true }));
}

export function LiveFrame({ v, width, height, tall, name, shown, operate, wantParts, marks, hint, onReady, onSize }: {
  v: string; width: number; height: number; tall: number; name: string; shown: boolean;
  /** It takes the pointer. */
  operate: boolean; wantParts: boolean; marks: readonly string[]; hint: string | null;
  onReady: (v: string, height: number) => void; onSize: (v: string, s: LiveSize) => void;
}) {
  const shared = useContext(SharedValues);
  const ref = useRef<HTMLIFrameElement>(null);
  const [there, setThere] = useState(false);
  const [broken, setBroken] = useState(false);
  const latest = useRef({ shared, onReady, onSize, name });
  latest.current = { shared, onReady, onSize, name };
  const post = (m: ToFrame) => ref.current?.contentWindow?.postMessage({ evoke: m }, '*');

  useEffect(() => {
    const heard = (values: Values) => post({ type: 'values', values });
    let leave = () => {};
    const listen = (e: MessageEvent) => {
      const m = (e.data as { evoke?: FromFrame } | null)?.evoke;
      if (!m || e.source !== ref.current?.contentWindow) return;
      const o = latest.current;
      switch (m.type) {
        case 'hello':
          heard(o.shared.now());
          leave();
          leave = o.shared.join(heard);
          return setThere(true);
        case 'ready': return o.onReady(v, m.height);
        case 'size': return o.onSize(v, { height: m.height, found: m.found, parts: m.parts ?? [] });
        case 'set': return o.shared.set(m.values, heard, m.byHand);
        case 'tell': return o.shared.tell(o.name, m.text);
        case 'error': setBroken(true); return o.shared.tell(o.name, `its script failed: ${m.message}`);
        case 'wheel': return wheelOn(ref.current, m, ref.current.getBoundingClientRect().width / width);
        case 'escape': window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })); return;
      }
    };
    window.addEventListener('message', listen);
    // One that never says it is ready is still something to look at.
    const late = setTimeout(() => latest.current.onReady(v, height), LATE_MS);
    return () => { window.removeEventListener('message', listen); clearTimeout(late); leave(); };
    // Another set of values to share: heard from the start.
  }, [v, width, height, shared]);
  useEffect(() => { if (there) post({ type: 'values', values: shared.now() }); }, [there, shared]);
  useEffect(() => { if (there) post({ type: 'marks', on: [...marks], hint }); }, [there, marks, hint]);
  useEffect(() => { if (there) post({ type: 'parts', on: wantParts }); }, [there, wantParts]);
  return (
    <>
      <iframe
        ref={ref} {...drawingSource(v)} sandbox="allow-scripts" allow="autoplay" title={name} scrolling="no" tabIndex={operate ? 0 : -1} className={operate ? 'nodrag nopan ux-operate' : undefined}
        style={{ width, height: tall, ...(shown ? {} : { visibility: 'hidden' }) }}
      />
      {broken && shown && <span className="ux-chip ux-chip-off" title="Its script failed. What went wrong goes along with the next thing you say.">Something in it stopped working</span>}
    </>
  );
}
