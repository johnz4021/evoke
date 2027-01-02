// The flow of a design page: each screen as a card with its drawing (or its picture), in the order people go through them. Click a
// card to open the screen; press + between two screens, or pick some of them (Shift and a click, or a drag beside them), to say something about that (ask-here.tsx); drag a screen to
// another place, or pull an arrow out of its side to another screen, or to an empty place to say what is there. What is changed here makes a version of the flow (flow.ts
// on the server), shown like the agent's own: what is new dashed, what is gone still there but faint.
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { BaseEdge, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider, useReactFlow, useStore, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react';
import { ScreenThumb, type Shot } from './screen';
import { Drawn } from './drawn';
import { findPart } from './drawn-parts';
import { isLive } from './frame-talk';
import { AskHere } from './ask-here';
import type { Attach } from './attach';
import { shiftFor, viewFor, type Look } from './ux-look';
import { layoutFlow, spotFor, type Card, type FlowLayout, type Spot } from './ux-layout';
import { askedText, pick, type Asked } from './ux-state';
import type { DrawingsState, Flow, FlowScreen } from './types';

/** One thing changed in the flow by hand. */
export type FlowEdit = { do: 'place'; screen: string; x: number; y: number; /** Where all of them stand. */ at: Places } | { do: 'move'; screen: string; after: string | null; before: string | null } | { do: 'remove' | 'restore'; screen: string } | { do: 'connect' | 'disconnect'; from: string; to: string };

/** Where frames were put, by id. */
export type Places = Readonly<Record<string, { x: number; y: number }>>;

const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(' ');

/** What a screen's card needs to say, besides the screen itself. */
export type CardState = {
  /** Its picture, where the running app is shown. */
  show: Shot | null;
  /** Its drawing, by name, what that is made in, and how big that makes its card. */
  drawn: string | null;
  at: Size | null;
  size: Card;
  /** Why there is neither. */
  empty: string;
  /** Its code was changed since it was drawn. */
  stale: boolean;
  busy: string | null;
  broken: string | null;
};
export type Size = Pick<DrawingsState, 'frame' | 'width' | 'height'>;

/** Before a screen has anything to show. */
export function NotYet({ waiting, children }: { waiting: boolean; children: string }) {
  return <div className={cls('ux-drawing', waiting && 'ux-wait')}><span className="muted small">{children}</span></div>;
}

/** What is outlined on the cards: what a reply is about, and what the link they point at names. Beside the cards' own data, so pointing at a link draws only the cards it is about again. */
export const Looks = createContext<{ on: readonly Look[]; hint: Look | null }>({ on: [], hint: null });
const useLooks = (id: string) => {
  const { on, hint } = useContext(Looks);
  const marks = useMemo(() => on.flatMap((l) => (l.id === id && l.part ? [l.part] : [])), [on, id]);
  return { named: hint?.id === id || on.some((l) => l.id === id), marks, hint: hint?.id === id ? hint.part : null };
};

/** From this share of its own size on, a drawing with a script takes the pointer; smaller, a click opens it. */
const OPERABLE = 0.45;

type CardData = { screen: FlowScreen; card: CardState; colour: number; still: boolean; picked: boolean; onEdit: (e: FlowEdit) => void; onPull: (id: string) => void };
const ScreenCard = memo(function ScreenCard({ data }: NodeProps<Node<CardData>>) {
  const { screen, card, colour } = data;
  const { size, at: drawnAt } = card;
  const live = !!card.drawn && isLive(card.drawn);
  const big = useStore((s) => live && !!drawnAt && (s.transform[2] * (size.w - 3)) / drawnAt.width >= OPERABLE);
  const { named, marks, hint } = useLooks(screen.id);
  const gone = screen.mark === 'gone';
  const out = gone ? `Put “${screen.name}” back` : `Take “${screen.name}” out of the flow`;
  return (
    <div className={cls('ux-card', live && big && 'ux-live', screen.mark && `ux-${screen.mark}`, colour > 0 && `ux-way-${colour}`, card.busy && 'ux-busy', named && 'ux-named', data.picked && 'ux-picked')} style={{ width: size.w, height: size.h }}>
      <Handle type="target" position={Position.Left} className="handle" isConnectable={false} />
      <Handle
        type="source" position={Position.Right} className={data.still || gone ? 'handle' : 'ux-port'} isConnectable={!data.still && !gone}
        title="Drag to another screen to lead there, or to an empty place to say what should be there" onClick={(e) => { e.stopPropagation(); if (!data.still && !gone) data.onPull(screen.id); }}
      />
      <div className="ux-picture" style={{ height: size.picture }}>
        {card.show ? <ScreenThumb show={card.show} name={screen.name} />
          : card.drawn && drawnAt ? <Drawn v={card.drawn} width={drawnAt.width} height={drawnAt.height} label={screen.name} operate={big && !gone} marks={marks} hint={hint} />
          : <NotYet waiting={!!card.busy}>{card.busy ? '' : card.empty}</NotYet>}
        {card.busy && <span className="ux-chip ux-chip-busy"><i className="building-dot" aria-hidden="true" />{card.busy}</span>}
        {!card.busy && card.broken && <span className="ux-chip ux-chip-off" title={card.broken}>Can’t be shown now</span>}
        {!card.busy && card.stale && <span className="ux-chip" title="The code of this screen was changed since it was drawn">Out of date</span>}
      </div>
      <div className="ux-name">
        <span title={screen.about}>{screen.name}</span>
        {screen.mark && <em className="ux-badge">{{ new: 'New', moved: 'Moved', gone: 'Taken out' }[screen.mark]}</em>}
      </div>
      {!data.still && <button className="ux-remove nodrag" title={out} aria-label={out} onClick={(e) => { e.stopPropagation(); data.onEdit({ do: gone ? 'restore' : 'remove', screen: screen.id }); }}>{gone ? '↩' : '×'}</button>}
    </div>
  );
});

type SpotData = { spot: Spot; label: string | null; level: boolean; back: boolean; /** One of its screens is taken out. */ out: boolean; target: boolean; asked: boolean; dragging: boolean; onAsk: (s: Spot) => void; onEdit: (e: FlowEdit) => void };
const SpotMark = memo(function SpotMark({ data }: NodeProps<Node<SpotData>>) {
  const { spot } = data;
  const way = spot.after && spot.before ? { from: spot.after, to: spot.before } : null;
  return (
    <div className={cls('ux-spot', data.level ? 'ux-level' : 'ux-down', data.dragging && 'ux-open', data.target && 'ux-target', data.asked && 'ux-asked', !data.label && !data.dragging && 'ux-end', data.back && 'ux-goes-back', spot.gone && 'ux-way-gone')}>
      {data.label && <span className="ux-label">{data.label}</span>}
      {spot.gone
        // To or from a screen that is out, it comes back with the screen.
        ? !data.out && <button className="ux-add nopan" aria-label="Put this way back" title="Put this way back" onClick={() => data.onEdit({ do: 'connect', ...way! })}>↩</button>
        : <button className="ux-add nopan" aria-label="Say something about this place" title="Say something about this place" onClick={() => data.onAsk(spot)}>+</button>}
      {way && !spot.gone && !data.dragging && <button className="ux-cut nopan" aria-label="Take this way out" title="Take this way out" onClick={() => data.onEdit({ do: 'disconnect', ...way })}>×</button>}
    </div>
  );
});

type ArrowData = { d: string; mark: 'new' | 'gone' | null; back: boolean };
const FlowArrowLine = memo(function FlowArrowLine({ data, markerEnd }: EdgeProps<Edge<ArrowData>>) {
  return <BaseEdge path={data!.d} markerEnd={markerEnd} className={cls('ux-line', data!.mark && `ux-line-${data!.mark}`, data!.back && 'ux-goes-back')} />;
});

/** Their sizes are known, so say so: otherwise React Flow hides each one it's given again until it has measured it, and a click meanwhile is lost. */
const sized = (width: number, height: number) => ({ initialWidth: width, initialHeight: height, measured: { width, height } });
/** As in ux.css. */
const SPOT = 30;

const nodeTypes = { screen: ScreenCard, spot: SpotMark };
const edgeTypes = { way: FlowArrowLine };

/** Kept clear around the flow, in pixels, and the smallest its screens are drawn before it runs off the side. */
const MARGIN = 72;
const READABLE = 0.66;
/** The closest it goes. */
const MOST = 3;

type Props = {
  flow: Flow;
  cards: Record<string, CardState>;
  /** Where they were put; without it, they go where the arrows put them. */
  at: Places | undefined;
  /** Nothing in it can be changed now. */
  still: boolean;
  /** Nothing can be said here either. */
  mute: boolean;
  /** Where they are saying something, and what happens when they do. */
  asking: Asked | null;
  onAsk: (at: Asked | null) => void;
  onSay: (said: string) => Promise<unknown>;
  /** The pictures that go with what they say. */
  attach: Attach;
  onOpen: (id: string) => void;
  onEdit: (e: FlowEdit) => void;
  /** Where to look now: a new object each time it should go there. */
  look: { at: readonly Look[] } | null;
  /** They moved the canvas, or something on it, themselves; or clicked beside everything. */
  onMoved: () => void;
  onAway: () => void;
};

/** Where everything goes, worked out again only when the flow itself is another. */
function useLayout(flow: Flow, cards: Readonly<Record<string, Card>>, at: Places | undefined): FlowLayout {
  const shape = JSON.stringify([flow.screens.map((s) => [s.id, s.branch, s.mark, cards[s.id]]), flow.arrows, at]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => layoutFlow(flow, Object.values(cards)[0], { cards, at }), [shape]);
}

/** A flow so small that only its shape shows, with what a version of it changes. */
export function FlowThumb({ flow, cards, at }: { flow: Flow; cards: Readonly<Record<string, Card>>; at: Places | undefined }) {
  const { boxes, arrows } = useLayout(flow, cards, at);
  const all = Object.values(boxes);
  const [x, y] = [Math.min(...all.map((b) => b.x)) - 60, Math.min(...all.map((b) => b.y)) - 60];
  const [w, h] = [Math.max(...all.map((b) => b.x + b.w)) + 60 - x, Math.max(...all.map((b) => b.y + b.h)) + 60 - y];
  const mark = (id: string) => flow.screens.find((s) => s.id === id)?.mark;
  return (
    <svg className="ux-flow-thumb" viewBox={`${x} ${y} ${w} ${h}`} aria-hidden="true">
      {arrows.map((a) => <path key={a.id} d={a.d} className={cls('ux-line', a.mark && `ux-line-${a.mark}`)} />)}
      {Object.entries(boxes).map(([id, b]) => <rect key={id} x={b.x} y={b.y} width={b.w} height={b.h} rx={26} className={cls(mark(id) && `ux-${mark(id)}`)} />)}
    </svg>
  );
}

function Canvas({ flow, cards, at: places, still, mute, look, asking, onAsk, onSay, attach, onOpen, onEdit, onMoved, onAway }: Props) {
  const rf = useReactFlow();
  const [drag, setDrag] = useState<{ id: string; x: number; y: number; spot: Spot | null } | null>(null);
  const sizes = useMemo(() => Object.fromEntries(Object.entries(cards).map(([id, c]) => [id, c.size])), [cards]);
  const layout = useLayout(flow, sizes, places);
  /** Moving one puts it there, rather than somewhere else in the order. */
  const placed = !!places && flow.screens.some((s) => places[s.id]);
  const count = Object.keys(layout.boxes).length;
  const frame = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => { if (e?.contentRect.width) setRoom({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }); });
    if (frame.current) watch.observe(frame.current);
    return () => watch.disconnect();
  }, []);
  // The whole flow, however small, which is how it opens; or its start, big enough to read.
  const [whole, setWhole] = useState(true);
  const show = (all: boolean, atOnce = false) => {
    if (!count || !room.w) return;
    const boxes = Object.values(layout.boxes);
    const [left, top] = [Math.min(...boxes.map((b) => b.x)), Math.min(...boxes.map((b) => b.y))];
    const [w, h] = [Math.max(...boxes.map((b) => b.x + b.w)) - left, Math.max(...boxes.map((b) => b.y + b.h)) - top];
    const fits = Math.min((room.w - 2 * MARGIN) / w, (room.h - 2 * MARGIN) / h, 1);
    const zoom = all ? fits : Math.max(fits, READABLE);
    const at = (size: number, from: number, of: number) => (size * zoom + 2 * MARGIN > of ? MARGIN : (of - size * zoom) / 2) - from * zoom;
    void rf.setViewport({ x: at(w, left, room.w), y: at(h, top, room.h), zoom }, { duration: atOnce || matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 250 });
    setWhole(all);
  };
  // At first, and when screens were added or taken out: moving a screen leaves the view where it is. When the window is
  // resized too, unless they have been somewhere else since.
  const been = useRef(false);
  const screens = `${count} ${placed} ${Math.max(0, ...Object.values(sizes).map((c) => c.h))}`;
  const shown = useRef('');
  useEffect(() => {
    if (!room.w || (been.current && shown.current === screens)) return;
    const first = !shown.current;
    shown.current = screens;
    been.current = false;
    show(true, first);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screens, room, rf]);

  // To what a reply is about, or a link in it: that screen (or what is on it) close up, or the few it names together.
  const went = useRef<Props['look']>(null);
  useEffect(() => {
    if (!look || !room.w || went.current === look) return;
    went.current = look;
    been.current = true;
    setWhole(false);
    const ids = [...new Set(look.at.map((l) => l.id))].filter((id) => layout.boxes[id]);
    const box = (id: string) => ({ x: layout.boxes[id]!.x, y: layout.boxes[id]!.y, w: layout.boxes[id]!.w, h: layout.boxes[id]!.h });
    const partOf = (l: Look | undefined) => {
      const [size, drawnAt] = [l && cards[l.id]?.size, l && cards[l.id]?.at];
      const doc = l?.part && drawnAt ? frame.current?.querySelector<HTMLIFrameElement>(`.react-flow__node[data-id="${CSS.escape(l.id)}"] iframe`)?.contentDocument : null;
      const r = doc?.body ? findPart(doc, l!.part!) : null;
      if (!r || !drawnAt || !size) return null;
      const [k, b, down] = [size.w / drawnAt.width, box(l!.id), shiftFor(r, drawnAt.height, doc!.documentElement.scrollHeight)];
      return { x: b.x + r.x * k, y: b.y + (r.y - down) * k, w: r.w * k, h: r.h * k };
    };
    const see = (some: string[], part: ReturnType<typeof partOf>) => viewFor({ boxes: some.map(box), part, room, most: Math.min(MOST, ...some.map((id) => { const c = cards[id]; return c?.at ? Math.max(1, c.at.width / c.size.w) : 1.6; })), least: READABLE });
    const one = look.at.length === 1 ? partOf(look.at[0]) : null;
    // Too far apart to be read together: the first one.
    const view = see(ids, one) ?? see(ids.slice(0, 1), look.at.filter((l) => l.id === ids[0]).length === 1 ? partOf(look.at.find((l) => l.id === ids[0])) : null);
    if (view) void rf.setViewport(view, { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 550 });
  }, [look, layout, room, rf, cards]);

  /** A place out of this screen, on a way of its own: where they let go of its arrow, or beside it. */
  const pull = useCallback((id: string, at?: { x: number; y: number }) => {
    const b = layout.boxes[id];
    if (b) onAsk({ id: `way-${id}`, after: id, before: null, x: at?.x ?? b.x + b.w + 40, y: at?.y ?? b.y + b.h + 40 });
  }, [layout, onAsk]);

  /** Being drawn with Shift down, beside the screens: what it touches is picked. */
  const [band, setBand] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const startBand = (e: React.MouseEvent) => {
    if (!e.shiftKey || e.button || mute || !(e.target as HTMLElement).classList.contains('react-flow__pane')) return;
    // Not a move of the canvas; and what is being typed keeps the cursor.
    e.stopPropagation();
    e.preventDefault();
    const off = frame.current!.getBoundingClientRect();
    const rect = (to: MouseEvent) => ({ x: Math.min(e.clientX, to.clientX) - off.x, y: Math.min(e.clientY, to.clientY) - off.y, w: Math.abs(to.clientX - e.clientX), h: Math.abs(to.clientY - e.clientY) });
    const move = (to: MouseEvent) => setBand(rect(to));
    const up = (to: MouseEvent) => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      setBand(null);
      const r = rect(to);
      if (r.w + r.h < 8) return;
      const { x, y, zoom } = rf.getViewport();
      const [l, t] = [(r.x - x) / zoom, (r.y - y) / zoom];
      const inside = flow.screens.filter((s) => { const b = layout.boxes[s.id]; return b && s.mark !== 'gone' && b.x < l + r.w / zoom && b.x + b.w > l && b.y < t + r.h / zoom && b.y + b.h > t; });
      if (inside.length) onAsk(pick(asking, inside.map((s) => s.id), false));
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  const press = (id: string, shift: boolean) => {
    if (!shift || mute) return onOpen(id);
    if (flow.screens.some((s) => s.id === id && s.mark !== 'gone')) onAsk(pick(asking, [id], true));
  };
  const around = (ids: readonly string[]) => {
    const all = ids.flatMap((id) => layout.boxes[id] ?? []);
    const [x, y] = [Math.min(...all.map((b) => b.x)), Math.min(...all.map((b) => b.y))];
    return { x, y, w: Math.max(...all.map((b) => b.x + b.w)) - x, h: Math.max(...all.map((b) => b.y + b.h)) - y };
  };

  const { nodes, edges } = useMemo(() => {
    const colourOf = (branch: string | null) => (branch && layout.branches.includes(branch) ? (layout.branches.indexOf(branch) % 5) + 1 : 0);
    const nodes: Node[] = [
      ...flow.screens.flatMap((s) => {
        const b = layout.boxes[s.id];
        const card = cards[s.id];
        if (!b || !card) return [];
        return [{ id: s.id, type: 'screen', ...sized(b.w, b.h), position: drag?.id === s.id ? { x: drag.x, y: drag.y } : { x: b.x, y: b.y }, data: { screen: s, card, colour: colourOf(s.branch), still, picked: !!asking && 'picked' in asking && asking.picked.includes(s.id), onEdit, onPull: pull }, draggable: !still && s.mark !== 'gone', zIndex: drag?.id === s.id ? 20 : 3, className: drag?.id === s.id ? 'ux-dragged' : undefined, ariaLabel: `${s.name}. Open this screen` }];
      }),
      ...layout.spots.map((p) => {
        const arrow = layout.arrows.find((a) => `on-${a.id}` === p.id);
        const own = !!drag && (p.after === drag.id || p.before === drag.id);
        const out = flow.screens.some((s) => s.mark === 'gone' && (s.id === p.after || s.id === p.before));
        return { id: `spot:${p.id}`, type: 'spot', ...sized(SPOT, SPOT), position: { x: p.x, y: p.y }, origin: [0.5, 0.5] as [number, number], draggable: false, selectable: false, focusable: false, zIndex: drag ? 30 : 5, data: { spot: p, label: arrow?.label ?? null, level: arrow?.level ?? true, back: !!arrow?.back, out, dragging: !!drag && !placed && !own && !p.gone, target: drag?.spot?.id === p.id, asked: !!asking && 'id' in asking && asking.id === p.id, onAsk, onEdit }, hidden: mute && !arrow, className: cls(still && 'ux-still', mute && 'ux-mute') };
      }),
    ];
    const edges: Edge[] = layout.arrows.map((a) => ({ id: a.id, source: a.from, target: a.to, type: 'way', data: { d: a.d, mark: a.mark, back: a.back }, className: a.branch && a.mark !== 'gone' ? `ux-way-${colourOf(a.branch)}` : undefined, markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18, color: a.mark === 'new' ? 'var(--ai)' : a.mark === 'gone' ? 'var(--line-strong)' : 'var(--path)' }, selectable: false, focusable: false }));
    return { nodes, edges };
  }, [layout, flow, cards, drag, still, mute, asking, onEdit, onAsk, pull, placed]);

  // Where the pointer is, which is what people aim with (and, when they let go, it can be further on than the card).
  const pointer = (e: MouseEvent | TouchEvent | React.MouseEvent) => {
    const at = 'clientX' in e ? e : e.changedTouches[0];
    return at ? { x: at.clientX, y: at.clientY } : null;
  };
  const over = (e: MouseEvent | TouchEvent | React.MouseEvent, id: string) => {
    const at = placed ? null : pointer(e);
    return at ? spotFor(layout.spots, id, rf.screenToFlowPosition(at)) : null;
  };
  /** An arrow pulled out of a screen: from where, until it is let go on another screen, or beside them all. */
  const pulled = useRef<{ x: number; y: number } | null>(null);
  const letGo = (e: MouseEvent | TouchEvent, from: string | undefined) => {
    const [start, end] = [pulled.current, pointer(e)];
    pulled.current = null;
    frame.current?.classList.remove('ux-pulling');
    // Only pressed: that is a click.
    if (!from || !start || !end || Math.hypot(end.x - start.x, end.y - start.y) < 12) return;
    const at = rf.screenToFlowPosition(end);
    const on = flow.screens.find((s) => { const b = layout.boxes[s.id]; return b && at.x >= b.x && at.x <= b.x + b.w && at.y >= b.y && at.y <= b.y + b.h; });
    if (!on) pull(from, at);
    else if (on.id !== from && on.mark !== 'gone') onEdit({ do: 'connect', from, to: on.id });
  };

  return (
    <>
    <ReactFlow
      ref={frame} className={drag ? 'ux-moving' : undefined}
      nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
      minZoom={0.02} maxZoom={MOST} zIndexMode="manual" nodeDragThreshold={6} nodesConnectable={!still} connectOnClick={false} elementsSelectable={false}
      onConnectStart={(e) => { pulled.current = pointer(e); frame.current?.classList.add('ux-pulling'); }}
      onConnectEnd={(e, s) => letGo(e, s.fromNode?.id)}
      // Two fingers move it, a pinch (or Ctrl or Cmd with the wheel) zooms.
      panOnScroll zoomOnScroll={false} zoomOnPinch proOptions={{ hideAttribution: true }}
      onMoveStart={(e) => { frame.current?.classList.add('ux-moving'); if (e) { been.current = true; onMoved(); setWhole(false); } }}
      onMoveEnd={() => frame.current?.classList.remove('ux-moving')}
      // Outlines stay as thin as they are, however close it goes.
      onMove={(_, v) => frame.current?.style.setProperty('--thin', String(1 / Math.max(1, v.zoom)))}
      // What they were typing is kept; an empty box goes.
      onPaneClick={(e) => { if (e.shiftKey) return; onAway(); if (!frame.current?.parentElement?.querySelector<HTMLTextAreaElement>('.ux-ask textarea')?.value.trim()) onAsk(null); }}
      onMouseDownCapture={startBand} selectionKeyCode={null} multiSelectionKeyCode={null}
      onNodeClick={(e, n) => { if (n.type === 'screen') press(n.id, e.shiftKey); }}
      onNodesChange={() => {}}
      onNodeDrag={(e, n) => {
        onMoved();
        setDrag({ id: n.id, x: n.position.x, y: n.position.y, spot: over(e, n.id) });
      }}
      onNodeDragStop={(e, n) => {
        const spot = over(e, n.id);
        if (placed) onEdit({ do: 'place', screen: n.id, x: n.position.x, y: n.position.y, at: Object.fromEntries(Object.entries(layout.boxes).map(([id, b]) => [id, { x: b.x, y: b.y }])) });
        else if (spot) onEdit({ do: 'move', screen: n.id, after: spot.after, before: spot.before });
        setDrag(null);
      }}
      onNodeDoubleClick={(e) => e.preventDefault()}
      zoomOnDoubleClick={false}
      onKeyDown={(e) => {
        const id = (e.target as HTMLElement).closest<HTMLElement>('.react-flow__node-screen')?.dataset.id;
        if (id && (e.key === 'Enter' || e.key === ' ') && (e.target as HTMLElement).classList.contains('react-flow__node')) { e.preventDefault(); press(id, e.shiftKey); }
      }}
    />
    {band && <div className="ux-band" style={{ left: band.x, top: band.y, width: band.w, height: band.h }} />}
    {asking && !mute && ('picked' in asking
      ? <AskHere key="picked" at={around(asking.picked)} about={askedText(asking, flow)} hint={asking.picked.length > 1 ? 'What about them?' : 'What about it?'} from={null} room={room} attach={attach} onSay={onSay} onClose={() => onAsk(null)} />
      : <AskHere key={`${asking.after} ${asking.before}`} at={{ ...(layout.spots.find((p) => p.id === asking.id) ?? asking), w: 0, h: 0 }} about={askedText(asking, flow)} hint={asking.id.startsWith('way-') ? 'What happens if they go this way?' : 'What should happen here?'} from={asking.id.startsWith('way-') ? layout.boxes[asking.after!] ?? null : null} room={room} attach={attach} onSay={onSay} onClose={() => onAsk(null)} />)}
    {count > 0 && <button className="pill-btn ux-whole" onClick={() => { been.current = whole; onMoved(); show(!whole); }}>{whole ? 'Zoom to the start' : 'See all'}</button>}
    </>
  );
}

export function FlowCanvas(props: Props) {
  return <ReactFlowProvider><Canvas {...props} /></ReactFlowProvider>;
}
