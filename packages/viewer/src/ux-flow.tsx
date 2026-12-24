// The flow of a design page: each screen as a card with its real picture, in the order people go through them. Click a
// card to open the screen; drag it to another place, or press + between two screens to add one. What is changed here is
// a plan (flow.ts on the server) until they build it, so a planned screen is a rough drawing and says it is new.
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { BaseEdge, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider, useReactFlow, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react';
import { ScreenThumb } from './screen';
import { CARD, layoutFlow, spotFor, type FlowLayout, type Spot } from './ux-layout';
import type { Flow, FlowScreen, FlowStep, ScreenShow } from './types';

const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(' ');

/** What a screen's card needs to say, besides the screen itself. */
export type CardState = { show: ScreenShow | null; drawing: Extract<FlowStep, { kind: 'add' }> | null; busy: string | null; broken: string | null; note: string | null };

export function Drawing({ elements, waiting, empty }: { elements: { kind: string; text: string }[] | undefined; waiting: boolean; empty: string }) {
  if (!elements?.length) return <div className={cls('ux-drawing', waiting && 'ux-wait')}><span className="muted small">{waiting ? 'Drawing it…' : empty}</span></div>;
  return (
    <div className="ux-drawing">
      {elements.map((e, i) => <span key={i} className={`sk sk-${e.kind}`}>{e.kind === 'image' ? `▧ ${e.text}` : e.text}</span>)}
    </div>
  );
}

type CardData = { screen: FlowScreen; card: CardState; colour: number; onRemove: (id: string) => void };
const ScreenCard = memo(function ScreenCard({ data }: NodeProps<Node<CardData>>) {
  const { screen, card, colour } = data;
  return (
    <div className={cls('ux-card', screen.planned && `ux-${screen.planned}`, colour > 0 && `ux-way-${colour}`, card.busy && 'ux-busy')} style={{ width: CARD.w, height: CARD.h }}>
      <Handle type="target" position={Position.Left} className="handle" />
      <Handle type="source" position={Position.Right} className="handle" />
      <div className="ux-picture" style={{ height: CARD.picture }}>
        {screen.planned === 'new'
          ? <Drawing elements={card.drawing?.drawing} waiting={card.drawing?.drawn === 'working'} empty={screen.about || 'Not drawn yet'} />
          : card.show ? <ScreenThumb show={card.show} name={screen.name} /> : <div className="ux-drawing ux-wait"><span className="muted small">No picture yet</span></div>}
        {card.busy && <span className="ux-chip ux-chip-busy"><i className="building-dot" aria-hidden="true" />{card.busy}</span>}
        {!card.busy && card.broken && <span className="ux-chip ux-chip-off" title={card.broken}>Can’t be shown now</span>}
      </div>
      <div className="ux-name">
        <span title={screen.about}>{screen.name}</span>
        {screen.planned && <em className="ux-badge">{screen.planned === 'new' ? 'New' : 'Moved'}</em>}
      </div>
      <button className="ux-remove nodrag" title={`Take “${screen.name}” out of the flow`} aria-label={`Take “${screen.name}” out of the flow`} onClick={(e) => { e.stopPropagation(); data.onRemove(screen.id); }}>×</button>
      {card.note && <p className="ux-note">{card.note}</p>}
    </div>
  );
});

type SpotData = { spot: Spot; label: string | null; level: boolean; target: boolean; dragging: boolean; onAdd: (s: Spot) => void };
const SpotMark = memo(function SpotMark({ data }: NodeProps<Node<SpotData>>) {
  return (
    <div className={cls('ux-spot', data.level ? 'ux-level' : 'ux-down', data.dragging && 'ux-open', data.target && 'ux-target', !data.label && !data.dragging && 'ux-end')}>
      {data.label && <span className="ux-label">{data.label}</span>}
      <button className="ux-add" aria-label="Add a screen here" title="Add a screen here" onClick={() => data.onAdd(data.spot)}>+</button>
    </div>
  );
});

type ArrowData = { d: string; planned: boolean };
const FlowArrowLine = memo(function FlowArrowLine({ data, markerEnd }: EdgeProps<Edge<ArrowData>>) {
  return <BaseEdge path={data!.d} markerEnd={markerEnd} className={cls('ux-line', data!.planned && 'ux-line-planned')} />;
});

const nodeTypes = { screen: ScreenCard, spot: SpotMark };
const edgeTypes = { way: FlowArrowLine };

type Props = {
  flow: Flow;
  cards: Record<string, CardState>;
  /** The flow as it is now is on show, not the plan: nothing can be moved. */
  still: boolean;
  onOpen: (id: string) => void;
  onMove: (id: string, spot: Spot) => void;
  onAdd: (spot: Spot) => void;
  onRemove: (id: string) => void;
};

function Canvas({ flow, cards, still, onOpen, onMove, onAdd, onRemove }: Props) {
  const rf = useReactFlow();
  const [layout, setLayout] = useState<FlowLayout | null>(null);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number; spot: Spot | null } | null>(null);
  const shape = JSON.stringify([flow.screens.map((s) => [s.id, s.branch]), flow.arrows]);
  const latest = useRef(shape);
  latest.current = shape;
  useEffect(() => {
    void layoutFlow(flow).then((l) => { if (latest.current === shape) setLayout(l); });
  }, [shape]);
  // Everything in view at first, and again when screens were added or taken out; not for a new picture or a drag.
  const count = layout ? Object.keys(layout.boxes).length : 0;
  useEffect(() => {
    if (count) requestAnimationFrame(() => void rf.fitView({ padding: 0.12, maxZoom: 1, minZoom: 0.35, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 250 }));
  }, [count, rf]);

  const { nodes, edges } = useMemo(() => {
    if (!layout) return { nodes: [], edges: [] };
    const colourOf = (branch: string | null) => (branch ? (layout.branches.indexOf(branch) % 5) + 1 : 0);
    const nodes: Node[] = [
      ...flow.screens.flatMap((s) => {
        const b = layout.boxes[s.id];
        const card = cards[s.id];
        if (!b || !card) return [];
        return [{ id: s.id, type: 'screen', position: drag?.id === s.id ? { x: drag.x, y: drag.y } : { x: b.x, y: b.y }, data: { screen: s, card, colour: colourOf(s.branch), onRemove }, draggable: !still, zIndex: drag?.id === s.id ? 20 : 3, className: drag?.id === s.id ? 'ux-dragged' : undefined, ariaLabel: `${s.name}. Open this screen` }];
      }),
      ...layout.spots.map((p) => {
        const arrow = layout.arrows.find((a) => `on-${a.id}` === p.id);
        const own = !!drag && (p.after === drag.id || p.before === drag.id);
        return { id: `spot:${p.id}`, type: 'spot', position: { x: p.x, y: p.y }, origin: [0.5, 0.5] as [number, number], draggable: false, selectable: false, focusable: false, zIndex: 5, data: { spot: p, label: arrow?.label ?? null, level: arrow?.level ?? true, dragging: !!drag && !own, target: drag?.spot?.id === p.id, onAdd }, hidden: still && !arrow, className: still ? 'ux-still' : undefined };
      }),
    ];
    const edges: Edge[] = layout.arrows.map((a) => ({ id: a.id, source: a.from, target: a.to, type: 'way', data: { d: a.d, planned: a.planned }, className: a.branch ? `ux-way-${colourOf(a.branch)}` : undefined, markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18, color: a.planned ? 'var(--ai)' : 'var(--path)' }, selectable: false, focusable: false }));
    return { nodes, edges };
  }, [layout, flow, cards, drag, still, onRemove, onAdd]);

  return (
    <ReactFlow
      nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
      minZoom={0.2} maxZoom={1.6} zIndexMode="manual" nodeDragThreshold={6} nodesConnectable={false} elementsSelectable={false}
      panOnScroll={false} proOptions={{ hideAttribution: true }}
      onNodeClick={(_, n) => { if (n.type === 'screen') onOpen(n.id); }}
      onNodesChange={() => {}}
      onNodeDrag={(_, n) => {
        if (!layout) return;
        const spot = spotFor(layout.spots, n.id, { x: n.position.x + CARD.w / 2, y: n.position.y + CARD.picture / 2 });
        setDrag({ id: n.id, x: n.position.x, y: n.position.y, spot });
      }}
      onNodeDragStop={(_, n) => {
        if (drag?.spot) onMove(n.id, drag.spot);
        setDrag(null);
      }}
      onNodeDoubleClick={(e) => e.preventDefault()}
      zoomOnDoubleClick={false}
      onKeyDown={(e) => {
        const id = (e.target as HTMLElement).closest<HTMLElement>('.react-flow__node-screen')?.dataset.id;
        if (id && (e.key === 'Enter' || e.key === ' ') && (e.target as HTMLElement).classList.contains('react-flow__node')) { e.preventDefault(); onOpen(id); }
      }}
    />
  );
}

export function FlowCanvas(props: Props) {
  return <ReactFlowProvider><Canvas {...props} /></ReactFlowProvider>;
}
