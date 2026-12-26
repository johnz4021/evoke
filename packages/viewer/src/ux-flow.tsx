// The flow of a design page: each screen as a card with its drawing (or its picture), in the order people go through them. Click a
// card to open the screen; drag it to another place, or press + between two screens to add one. What is changed here is
// a plan (flow.ts on the server) until they build it, so a planned screen says it is new.
import { createContext, memo, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { BaseEdge, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider, useReactFlow, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react';
import { ScreenThumb } from './screen';
import { Drawn } from './drawn';
import { findPart } from './drawn-parts';
import { shiftFor, viewFor, type Look } from './ux-look';
import { layoutFlow, spotFor, type Card, type FlowLayout, type Spot } from './ux-layout';
import type { DrawingsState, Flow, FlowScreen, ScreenShow } from './types';

const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(' ');

/** What a screen's card needs to say, besides the screen itself. */
export type CardState = {
  /** Its picture, where the running app is shown. */
  show: ScreenShow | null;
  /** Its drawing, by name. */
  drawn: string | null;
  /** Why there is neither. */
  empty: string;
  /** Its code was changed since it was drawn. */
  stale: boolean;
  busy: string | null;
  broken: string | null;
  note: string | null;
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

type CardData = { screen: FlowScreen; card: CardState; size: Card; drawnAt: Size | null; colour: number; onRemove: (id: string) => void };
const ScreenCard = memo(function ScreenCard({ data }: NodeProps<Node<CardData>>) {
  const { screen, card, colour, size, drawnAt } = data;
  const { named, marks, hint } = useLooks(screen.id);
  return (
    <div className={cls('ux-card', screen.planned && `ux-${screen.planned}`, colour > 0 && `ux-way-${colour}`, card.busy && 'ux-busy', named && 'ux-named')} style={{ width: size.w, height: size.h }}>
      <Handle type="target" position={Position.Left} className="handle" />
      <Handle type="source" position={Position.Right} className="handle" />
      <div className="ux-picture" style={{ height: size.picture }}>
        {card.show ? <ScreenThumb show={card.show} name={screen.name} />
          : card.drawn && drawnAt ? <Drawn v={card.drawn} width={drawnAt.width} height={drawnAt.height} label={`The screen “${screen.name}”, drawn from the code`} marks={marks} hint={hint} />
          : <NotYet waiting={!!card.busy}>{card.busy ? '' : card.empty}</NotYet>}
        {card.busy && <span className="ux-chip ux-chip-busy"><i className="building-dot" aria-hidden="true" />{card.busy}</span>}
        {!card.busy && card.broken && <span className="ux-chip ux-chip-off" title={card.broken}>Can’t be shown now</span>}
        {!card.busy && card.stale && <span className="ux-chip" title="The code of this screen was changed since it was drawn">Out of date</span>}
      </div>
      <div className="ux-name">
        <span title={screen.about}>{screen.name}</span>
        {screen.planned && <em className="ux-badge">{screen.planned === 'new' ? 'New' : 'Moved'}</em>}
      </div>
      <button className="ux-remove nodrag" title={`Take “${screen.name}” out of the flow`} aria-label={`Take “${screen.name}” out of the flow`} onClick={(e) => { e.stopPropagation(); data.onRemove(screen.id); }}>×</button>
      {card.note && <p className={cls('ux-note', !colour && 'ux-above')}>{card.note}</p>}
    </div>
  );
});

type SpotData = { spot: Spot; label: string | null; level: boolean; back: boolean; target: boolean; dragging: boolean; onAdd: (s: Spot) => void };
const SpotMark = memo(function SpotMark({ data }: NodeProps<Node<SpotData>>) {
  return (
    <div className={cls('ux-spot', data.level ? 'ux-level' : 'ux-down', data.dragging && 'ux-open', data.target && 'ux-target', !data.label && !data.dragging && 'ux-end', data.back && 'ux-goes-back')}>
      {data.label && <span className="ux-label">{data.label}</span>}
      <button className="ux-add" aria-label="Add a screen here" title="Add a screen here" onClick={() => data.onAdd(data.spot)}>+</button>
    </div>
  );
});

type ArrowData = { d: string; planned: boolean; back: boolean };
const FlowArrowLine = memo(function FlowArrowLine({ data, markerEnd }: EdgeProps<Edge<ArrowData>>) {
  return <BaseEdge path={data!.d} markerEnd={markerEnd} className={cls('ux-line', data!.planned && 'ux-line-planned', data!.back && 'ux-goes-back')} />;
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
  /** How big a card is, and the size its drawing is made at. */
  size: Card;
  drawnAt: Size | null;
  /** The flow as it is now is on show, not the plan: nothing can be moved. */
  still: boolean;
  onOpen: (id: string) => void;
  onMove: (id: string, spot: Spot) => void;
  onAdd: (spot: Spot) => void;
  onRemove: (id: string) => void;
  /** Where to look now: a new object each time it should go there. */
  look: { at: readonly Look[] } | null;
  /** They moved the canvas, or something on it, themselves; or clicked beside everything. */
  onMoved: () => void;
  onAway: () => void;
};

function Canvas({ flow, cards, size, drawnAt, still, look, onOpen, onMove, onAdd, onRemove, onMoved, onAway }: Props) {
  const rf = useReactFlow();
  const [drag, setDrag] = useState<{ id: string; x: number; y: number; spot: Spot | null } | null>(null);
  const shape = JSON.stringify([flow.screens.map((s) => [s.id, s.branch]), flow.arrows, size]);
  // Not laid out again for a new picture or a drag.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const layout = useMemo<FlowLayout>(() => layoutFlow(flow, size), [shape]);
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
  const screens = `${count} ${size.h}`;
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
    const box = (id: string) => ({ x: layout.boxes[id]!.x, y: layout.boxes[id]!.y, w: size.w, h: size.h });
    const partOf = (l: Look | undefined) => {
      const doc = l?.part && drawnAt ? frame.current?.querySelector<HTMLIFrameElement>(`.react-flow__node[data-id="${CSS.escape(l.id)}"] iframe`)?.contentDocument : null;
      const r = doc?.body ? findPart(doc, l!.part!) : null;
      if (!r || !drawnAt) return null;
      const [k, b, down] = [size.w / drawnAt.width, box(l!.id), shiftFor(r, drawnAt.height, doc!.documentElement.scrollHeight)];
      return { x: b.x + r.x * k, y: b.y + (r.y - down) * k, w: r.w * k, h: r.h * k };
    };
    const see = (some: string[], part: ReturnType<typeof partOf>) => viewFor({ boxes: some.map(box), part, room, most: Math.min(MOST, drawnAt ? drawnAt.width / size.w : 1.6), least: READABLE });
    const one = look.at.length === 1 ? partOf(look.at[0]) : null;
    // Too far apart to be read together: the first one.
    const view = see(ids, one) ?? see(ids.slice(0, 1), look.at.filter((l) => l.id === ids[0]).length === 1 ? partOf(look.at.find((l) => l.id === ids[0])) : null);
    if (view) void rf.setViewport(view, { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 550 });
  }, [look, layout, room, rf, size, drawnAt]);

  const { nodes, edges } = useMemo(() => {
    const colourOf = (branch: string | null) => (branch ? (layout.branches.indexOf(branch) % 5) + 1 : 0);
    const nodes: Node[] = [
      ...flow.screens.flatMap((s) => {
        const b = layout.boxes[s.id];
        const card = cards[s.id];
        if (!b || !card) return [];
        return [{ id: s.id, type: 'screen', ...sized(size.w, size.h), position: drag?.id === s.id ? { x: drag.x, y: drag.y } : { x: b.x, y: b.y }, data: { screen: s, card, size, drawnAt, colour: colourOf(s.branch), onRemove }, draggable: !still, zIndex: drag?.id === s.id ? 20 : 3, className: drag?.id === s.id ? 'ux-dragged' : undefined, ariaLabel: `${s.name}. Open this screen` }];
      }),
      ...layout.spots.map((p) => {
        const arrow = layout.arrows.find((a) => `on-${a.id}` === p.id);
        const own = !!drag && (p.after === drag.id || p.before === drag.id);
        return { id: `spot:${p.id}`, type: 'spot', ...sized(SPOT, SPOT), position: { x: p.x, y: p.y }, origin: [0.5, 0.5] as [number, number], draggable: false, selectable: false, focusable: false, zIndex: drag ? 30 : 5, data: { spot: p, label: arrow?.label ?? null, level: arrow?.level ?? true, back: !!arrow?.back, dragging: !!drag && !own, target: drag?.spot?.id === p.id, onAdd }, hidden: still && !arrow, className: still ? 'ux-still' : undefined };
      }),
    ];
    const edges: Edge[] = layout.arrows.map((a) => ({ id: a.id, source: a.from, target: a.to, type: 'way', data: { d: a.d, planned: a.planned, back: a.back }, className: a.branch ? `ux-way-${colourOf(a.branch)}` : undefined, markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18, color: a.planned ? 'var(--ai)' : 'var(--path)' }, selectable: false, focusable: false }));
    return { nodes, edges };
  }, [layout, flow, cards, size, drawnAt, drag, still, onRemove, onAdd]);

  // Where the pointer is, which is what people aim with (and, when they let go, it can be further on than the card).
  const over = (e: MouseEvent | TouchEvent | React.MouseEvent, id: string) => {
    const at = 'clientX' in e ? e : e.changedTouches[0];
    return at ? spotFor(layout.spots, id, rf.screenToFlowPosition({ x: at.clientX, y: at.clientY })) : null;
  };

  return (
    <>
    <ReactFlow
      ref={frame}
      nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
      minZoom={0.1} maxZoom={MOST} zIndexMode="manual" nodeDragThreshold={6} nodesConnectable={false} elementsSelectable={false}
      // Two fingers move it, a pinch (or Ctrl or Cmd with the wheel) zooms.
      panOnScroll zoomOnScroll={false} zoomOnPinch proOptions={{ hideAttribution: true }}
      onMoveStart={(e) => { if (e) { been.current = true; onMoved(); setWhole(false); } }}
      // Outlines stay as thin as they are, however close it goes.
      onMove={(_, v) => frame.current?.style.setProperty('--thin', String(1 / Math.max(1, v.zoom)))}
      onPaneClick={onAway}
      onNodeClick={(_, n) => { if (n.type === 'screen') onOpen(n.id); }}
      onNodesChange={() => {}}
      onNodeDrag={(e, n) => {
        onMoved();
        setDrag({ id: n.id, x: n.position.x, y: n.position.y, spot: over(e, n.id) });
      }}
      onNodeDragStop={(e, n) => {
        const spot = over(e, n.id);
        if (spot) onMove(n.id, spot);
        setDrag(null);
      }}
      onNodeDoubleClick={(e) => e.preventDefault()}
      zoomOnDoubleClick={false}
      onKeyDown={(e) => {
        const id = (e.target as HTMLElement).closest<HTMLElement>('.react-flow__node-screen')?.dataset.id;
        if (id && (e.key === 'Enter' || e.key === ' ') && (e.target as HTMLElement).classList.contains('react-flow__node')) { e.preventDefault(); onOpen(id); }
      }}
    />
    <button className="pill-btn ux-whole" onClick={() => { been.current = whole; onMoved(); show(!whole); }}>{whole ? 'Zoom to the start' : 'See all'}</button>
    </>
  );
}

export function FlowCanvas(props: Props) {
  return <ReactFlowProvider><Canvas {...props} /></ReactFlowProvider>;
}
