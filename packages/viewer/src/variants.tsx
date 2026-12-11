// The several like things a box stands for (its agents, its kinds of message), called "kinds" on the page and
// `variants` in the map format. A box lists them folded ("6 kinds ▾"); its bubble shows them in full; and a box the
// code thinks stands for several kinds offers the Kinds pill (graph.tsx), which asks Claude to show them however reads best.
import { asksInChat } from './asking';
import type { CheckReport, CodeMap, Insides, MapNode, MapVariant, PageAgent } from './types';

/** The kinds a box lists that the checker confirmed, in the box's order. One it couldn't confirm is left off. */
export function shownVariants(node: MapNode | undefined, report: CheckReport | null): MapVariant[] {
  const checks = node && report?.variants?.[node.id];
  if (!node?.variants?.length || !checks) return [];
  return node.variants.filter((_, i) => checks[i]?.status === 'confirmed');
}

/** "6 kinds", "1 kind". */
export const kindsLabel = (n: number) => (n === 1 ? '1 kind' : `${n} kinds`);

/** The question Show the kinds asks, about one box. */
export const kindsQuestion = (name: string) => `What kinds of "${name}" are there, and how do they differ?`;

/** The kinds a box lists, each with when it applies and what it does differently, and where it is in the code. */
export function VariantList({ variants, compact = false }: { variants: MapVariant[]; compact?: boolean }) {
  return (
    <ul className={compact ? 'variant-list compact' : 'variant-list'}>
      {variants.map((v, i) => {
        const at = v.evidence[0];
        return (
          <li key={`${v.name}-${i}`}>
            <span className="variant-name">{v.name}</span>
            {v.when && <span className="variant-when">{v.when}</span>}
            {v.what && <span className="variant-what">{v.what}</span>}
            {!compact && at && <span className="variant-at" title={`${at.file}:${at.line}`}>{at.file.split('/').pop()}:{at.line}</span>}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * In a box's bubble: the kinds it lists. Where the page can't start work itself (an agent's chat), a box the code thinks
 * stands for several kinds says to ask there; elsewhere that is the Kinds pill on the box (graph.tsx).
 */
export function KindsCard({ map, report, box, insides, agent }: {
  map: CodeMap;
  report: CheckReport | null;
  box: string;
  insides: Insides | null;
  agent: PageAgent;
}) {
  const node = map.nodes.find((n) => n.id === box);
  const shown = shownVariants(node, report);
  if (!node) return null;
  if (shown.length) {
    return (
      <div className="kinds-card">
        <div className="eyebrow">{kindsLabel(shown.length)}</div>
        <VariantList variants={shown} />
      </div>
    );
  }
  if (insides?.variants?.[box] && asksInChat(agent)) return <p className="muted small">To see its kinds, ask in the {agent.name} chat: “{kindsQuestion(node.name)}”</p>;
  return null;
}
