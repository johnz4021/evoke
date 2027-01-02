// A drawing of one of the app's screens (drawings.ts on the server), shown at any size. The agent wrote its HTML, so it
// sits in a frame of its own that can't run anything (`sandbox` without scripts, and the rules it is served with); this
// page only measures what is in it, to know what can be pointed at. One with a script is another kind of frame (live-frame.tsx),
// which says those things itself and, with `operate`, takes the pointer.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { drawingSource } from './api';
import { findPart, partsOf, type Part } from './drawn-parts';
import { isLive } from './frame-talk';
import { LiveFrame, type LiveSize } from './live-frame';
import { shiftFor, type Rect } from './ux-look';

const NONE: readonly string[] = [];
/** What a drawing turned out to hold: its whole height (it can be taller than a screen) and its parts. */
export type Measured = { height: number; parts: Part[] };

function Frame({ v, width, height, whole, shown, onReady }: { v: string; width: number; height: number; whole: boolean; shown: boolean; onReady: (v: string, m: Measured, doc: Document | null) => void }) {
  const [tall, setTall] = useState(height);
  return (
    <iframe
      {...drawingSource(v)} sandbox="allow-same-origin" tabIndex={-1} aria-hidden="true" title="" scrolling="no"
      style={{ width, height: whole ? tall : height, ...(shown ? {} : { visibility: 'hidden' }) }}
      onLoad={(e) => {
        const doc = e.currentTarget.contentDocument;
        if (!doc?.body) return;
        // Its fonts change where things are, so it is measured once they are in (or can't be had).
        const measure = () => {
          const full = Math.max(height, Math.ceil(doc.documentElement.scrollHeight));
          setTall(full);
          onReady(v, { height: full, parts: partsOf(doc) }, doc);
        };
        void doc.fonts.ready.then(measure, measure);
      }}
    />
  );
}

/**
 * The drawing `v`, as wide as its place. Another drawing takes over once it is there, so a change never blinks.
 * `whole`: all of a screen that scrolls, rather than its top. `marks`: things on it a reply names, outlined (`hint`: only
 * while its link is pointed at); the first is brought into view.
 */
export function Drawn({ v, width, height, label, whole = false, operate = false, onMeasured, marks = NONE, hint = null }: { v: string; width: number; height: number; label: string; whole?: boolean; operate?: boolean; onMeasured?: (v: string, m: Measured) => void; marks?: readonly string[]; hint?: string | null }) {
  const [on, setOn] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  const [tall, setTall] = useState(height);
  const [found, setFound] = useState<Rect[]>([]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // The width it is laid out at, whatever the canvas around it is zoomed to.
    const fit = () => setScale(el.offsetWidth / width);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [width]);
  const latest = useRef(v);
  latest.current = v;
  const doc = useRef<Document | null>(null);
  const ready = useCallback((which: string, m: Measured, of: Document | null) => {
    if (which !== latest.current) return;
    doc.current = of;
    setOn(which);
    setTall(m.height);
    onMeasured?.(which, m);
  }, [onMeasured]);
  const liveReady = useCallback((which: string, h: number) => ready(which, { height: Math.max(height, h), parts: [] }, null), [ready, height]);
  const liveSize = useCallback((which: string, s: LiveSize) => {
    if (which !== latest.current) return;
    const full = Math.max(height, s.height);
    setTall(full);
    setFound(s.found);
    onMeasured?.(which, { height: full, parts: s.parts });
  }, [height, onMeasured]);
  // Back to one that is still on show (an undo before the next was ready): it doesn't load again.
  useEffect(() => { if (on !== v && on === null) setTall(height); }, [on, v, height]);
  useEffect(() => {
    // One with a script says itself where they are.
    if (isLive(on ?? '')) return;
    const d = doc.current;
    setFound(d?.body ? [...new Set([...marks, ...(hint ? [hint] : [])])].flatMap((m) => findPart(d, m) ?? []) : []);
  }, [marks, hint, on, tall]);
  // What a reply was just said to be about is scrolled to, once; pointing at a link moves nothing.
  const gone = useRef<readonly string[]>(NONE);
  useEffect(() => {
    if (!whole || !marks.length || !found.length || gone.current === marks) return;
    gone.current = marks;
    ref.current?.querySelector('.ux-mark')?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [whole, marks, found]);
  const shift = whole ? 0 : shiftFor(found[0] ?? null, height, tall);
  const both = [...new Set([on, v])].filter((x): x is string => !!x);
  return (
    <div ref={ref} className="drawn" role={isLive(v) ? 'group' : 'img'} aria-label={label} style={whole ? { height: tall * scale } : undefined}>
      <div className="drawn-page" style={{ width, transform: `translateY(${-shift * scale}px) scale(${scale})` }}>
        {both.map((x) => isLive(x) ? <LiveFrame key={x} v={x} width={width} height={height} tall={whole || shift > 0 ? tall : height} name={label} shown={x === on} operate={operate && x === on} wantParts={!!onMeasured} marks={marks} hint={hint} onReady={liveReady} onSize={liveSize} />
          : <Frame key={x} v={x} width={width} height={height} whole={whole || shift > 0} shown={x === on} onReady={ready} />)}
      </div>
      {found.map((r, i) => <span key={i} className="ux-mark" style={{ left: r.x * scale, top: (r.y - shift) * scale, width: r.w * scale, height: r.h * scale }} />)}
    </div>
  );
}
