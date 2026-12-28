// The box that opens at a place in the flow: on an arrow, at either end, or where they let go of an arrow pulled out of a
// screen. What is typed is a message like any other, in the same conversation, which goes with the place it was said at.
// What should come of it is the agent's to judge: it used to be a form for a new screen, which had them decide that a
// screen is the answer before they had said what they meant.
import { useEffect, useRef, useState } from 'react';
import { useReactFlow, useViewport } from '@xyflow/react';
import type { Spot } from './ux-layout';
import type { Flow } from './types';

/** As in ux.css: how wide it is, how high at least, and how far it keeps from its place and from the edges. */
const SIZE = { w: 320, h: 150 };
const GAP = 22;
const EDGE = 12;

/** Where the box goes, for a place on the screen: under it, or over it where there is no room under. */
export function askAt(at: { x: number; y: number }, room: { w: number; h: number }): { left: number; top?: number; bottom?: number } {
  const left = Math.max(EDGE, Math.min(room.w - SIZE.w - EDGE, at.x - SIZE.w / 2));
  return at.y + GAP + SIZE.h + EDGE <= room.h ? { left, top: Math.max(EDGE, at.y + GAP) } : { left, bottom: Math.max(EDGE, Math.min(room.h - SIZE.h - EDGE, room.h - at.y + GAP)) };
}

/** What the place is called, over the box. */
function Place({ at, flow, off }: { at: Spot; flow: Flow; off: boolean }) {
  const name = (id: string | null) => <strong>{flow.screens.find((s) => s.id === id)?.name}</strong>;
  if (at.after && at.before) return <>Between {name(at.after)} and {name(at.before)}</>;
  if (at.before) return <>Before {name(at.before)}</>;
  return off ? <>Another way from {name(at.after)}</> : <>After {name(at.after)}</>;
}

export function AskHere({ at, flow, from, room, onSay, onClose }: { at: Spot; flow: Flow; /** The screen an arrow was pulled out of. */ from: { x: number; y: number; w: number; h: number } | null; room: { w: number; h: number }; onSay: (said: string) => Promise<unknown>; onClose: () => void }) {
  const rf = useReactFlow();
  const view = useViewport();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const on = (p: { x: number; y: number }) => ({ x: p.x * view.zoom + view.x, y: p.y * view.zoom + view.y });
  const spot = on(at);
  // Its place may be off the side of the canvas: bring it in, once.
  useEffect(() => {
    const [dx, dy] = [spot.x < EDGE ? EDGE + 40 - spot.x : spot.x > room.w - EDGE ? room.w - EDGE - 40 - spot.x : 0, spot.y < EDGE ? EDGE + 40 - spot.y : spot.y > room.h - EDGE ? room.h - EDGE - 40 - spot.y : 0];
    if (dx || dy) void rf.setViewport({ x: view.x + dx, y: view.y + dy, zoom: view.zoom }, { duration: 200 });
    box.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const send = () => {
    const said = text.trim();
    if (!said || sending) return;
    setSending(true);
    // It closes once it has arrived; when it couldn't, what they typed is still here.
    void onSay(said).then(onClose, () => setSending(false));
  };
  const start = from && on({ x: from.x + from.w, y: from.y + from.h / 2 });
  return (
    <>
      {start && <svg className="ux-ask-line" aria-hidden="true"><path d={`M ${start.x} ${start.y} C ${start.x + 50} ${start.y}, ${spot.x} ${spot.y - 50}, ${spot.x} ${spot.y}`} /><circle cx={spot.x} cy={spot.y} r={5} /></svg>}
      <form className="ux-ask" style={{ width: SIZE.w, ...askAt(spot, room) }} onSubmit={(e) => { e.preventDefault(); send(); }}>
        <p><Place at={at} flow={flow} off={!!from && flow.arrows.some((a) => a.from === at.after && a.mark !== 'gone')} /><button type="button" className="ux-say-clear" aria-label="Close" title="Close" onClick={onClose}>×</button></p>
        <textarea
          ref={box} rows={2} value={text} maxLength={4000} aria-label="Say something about this place" placeholder={from ? 'What happens if they go this way?' : 'What should happen here?'}
          onChange={(e) => { setText(e.target.value); e.target.style.height = 'auto'; e.target.style.height = `${Math.min(e.target.scrollHeight + 2, 160)}px`; }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
        />
        <button className="btn primary" disabled={!text.trim() || sending}>Send</button>
      </form>
    </>
  );
}
