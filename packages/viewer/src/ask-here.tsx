// The box that opens at a place in the flow (on an arrow, at either end, or where they let go of an arrow pulled out of a
// screen), or beside the screens they picked. What is typed is a message like any other, in the same conversation, which goes with what it was said about.
// What should come of it is the agent's to judge: it used to be a form for a new screen, which had them decide that a
// screen is the answer before they had said what they meant.
import { useEffect, useRef, useState } from 'react';
import { useReactFlow, useViewport } from '@xyflow/react';
import { AttachButton, Pictures, type Attach } from './attach';

/** As in ux.css: how wide it is, how high at least, and how far it keeps from its place and from the edges. */
const SIZE = { w: 320, h: 150 };
const GAP = 22;
const EDGE = 12;

type Rect = { x: number; y: number; w: number; h: number };
/** Where the box goes, for what it is about on the screen: under it, over it, or beside it, whichever has room first. */
export function askAt(at: Rect, room: { w: number; h: number }): { left: number; top?: number; bottom?: number } {
  const within = (v: number, size: number, of: number) => Math.max(EDGE, Math.min(of - size - EDGE, v));
  const left = within(at.x + at.w / 2 - SIZE.w / 2, SIZE.w, room.w);
  const under = at.y + at.h + GAP;
  if (under + SIZE.h + EDGE <= room.h) return { left, top: Math.max(EDGE, under) };
  // From its bottom, so it grows away from what it is about.
  if (at.y - GAP - SIZE.h >= EDGE) return { left, bottom: within(room.h - at.y + GAP, SIZE.h, room.h) };
  const top = within(at.y + at.h / 2 - SIZE.h / 2, SIZE.h, room.h);
  if (at.x + at.w + GAP + SIZE.w + EDGE <= room.w) return { left: Math.max(EDGE, at.x + at.w + GAP), top };
  if (at.x - GAP - SIZE.w >= EDGE) return { left: at.x - GAP - SIZE.w, top };
  return { left, bottom: EDGE };
}

export function AskHere({ at, about, hint, from, room, attach, onSay, onClose }: { /** Where that is in the flow. */ at: Rect; /** What it is about, with names in quotes. */ about: string; hint: string; /** The screen an arrow was pulled out of. */ from: Rect | null; room: { w: number; h: number }; attach: Attach; onSay: (said: string) => Promise<unknown>; onClose: () => void }) {
  const rf = useReactFlow();
  const view = useViewport();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const on = (p: { x: number; y: number }) => ({ x: p.x * view.zoom + view.x, y: p.y * view.zoom + view.y });
  const spot = on(at);
  // A place may be off the side of the canvas: bring it in, once.
  useEffect(() => {
    if (at.w) return;
    const [dx, dy] = [spot.x < EDGE ? EDGE + 40 - spot.x : spot.x > room.w - EDGE ? room.w - EDGE - 40 - spot.x : 0, spot.y < EDGE ? EDGE + 40 - spot.y : spot.y > room.h - EDGE ? room.h - EDGE - 40 - spot.y : 0];
    if (dx || dy) void rf.setViewport({ x: view.x + dx, y: view.y + dy, zoom: view.zoom }, { duration: 200 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => box.current?.focus({ preventScroll: true }), [about]);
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
      <form className="ux-ask" style={{ width: SIZE.w, ...askAt({ ...spot, w: at.w * view.zoom, h: at.h * view.zoom }, room) }} onSubmit={(e) => { e.preventDefault(); send(); }}>
        <p>{about.split(/“(.*?)”/).map((x, i) => (i % 2 ? <strong key={i}>{x}</strong> : x))}<button type="button" className="ux-say-clear" aria-label="Close" title="Close" onClick={onClose}>×</button></p>
        <textarea
          ref={box} rows={2} value={text} maxLength={4000} aria-label={`Say something about this: ${about}`} placeholder={hint}
          onChange={(e) => { setText(e.target.value); e.target.style.height = 'auto'; e.target.style.height = `${Math.min(e.target.scrollHeight + 2, 160)}px`; }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
        />
        <Pictures attach={attach} />
        <div className="ux-say-end"><AttachButton attach={attach} /><button className="btn primary" disabled={!text.trim() || sending}>Send</button></div>
      </form>
    </>
  );
}
