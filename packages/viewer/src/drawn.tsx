// A drawing of one of the app's screens (drawings.ts on the server), shown at any size. The agent wrote its HTML, so it
// sits in a frame of its own that can't run anything (`sandbox` without scripts, and the rules it is served with); this
// page only measures what is in it, to know what can be pointed at.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { drawingUrl } from './api';
import { partsOf, type Part } from './drawn-parts';

/** What a drawing turned out to hold: its whole height (it can be taller than a screen) and its parts. */
export type Measured = { height: number; parts: Part[] };

function Frame({ v, width, height, whole, shown, onReady }: { v: string; width: number; height: number; whole: boolean; shown: boolean; onReady: (v: string, m: Measured) => void }) {
  const [tall, setTall] = useState(height);
  return (
    <iframe
      src={drawingUrl(v)} sandbox="allow-same-origin" tabIndex={-1} aria-hidden="true" title="" scrolling="no"
      style={{ width, height: whole ? tall : height, ...(shown ? {} : { visibility: 'hidden' }) }}
      onLoad={(e) => {
        const doc = e.currentTarget.contentDocument;
        if (!doc?.body) return;
        // Its fonts change where things are, so it is measured once they are in (or can't be had).
        const measure = () => {
          const full = Math.max(height, Math.ceil(doc.documentElement.scrollHeight));
          setTall(full);
          onReady(v, { height: full, parts: partsOf(doc) });
        };
        void doc.fonts.ready.then(measure, measure);
      }}
    />
  );
}

/**
 * The drawing `v`, as wide as its place. Another drawing takes over once it is there, so a change never blinks.
 * `whole`: all of a screen that scrolls, rather than its top.
 */
export function Drawn({ v, width, height, label, whole = false, onMeasured }: { v: string; width: number; height: number; label: string; whole?: boolean; onMeasured?: (v: string, m: Measured) => void }) {
  const [on, setOn] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  const [tall, setTall] = useState(height);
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
  const ready = useCallback((which: string, m: Measured) => {
    if (which !== latest.current) return;
    setOn(which);
    setTall(m.height);
    onMeasured?.(which, m);
  }, [onMeasured]);
  // Back to one that is still on show (an undo before the next was ready): it doesn't load again.
  useEffect(() => { if (on !== v && on === null) setTall(height); }, [on, v, height]);
  const both = [...new Set([on, v])].filter((x): x is string => !!x);
  return (
    <div ref={ref} className="drawn" role="img" aria-label={label} style={whole ? { height: tall * scale } : undefined}>
      <div className="drawn-page" style={{ width, transform: `scale(${scale})` }}>
        {both.map((x) => <Frame key={x} v={x} width={width} height={height} whole={whole} shown={x === on} onReady={ready} />)}
      </div>
    </div>
  );
}
