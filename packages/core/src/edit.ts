// Changing a flow after it's made: a repair round's changes, or those after a change to the code, are patched in. Every
// change goes back through `parseMap`, so ids stay unique and references stay valid.
import { parseMap, type CodeMap, type ParseResult } from './format';

/** The flow without the given ids, and without arrows to or from screens that went. */
export function removeFromMap(map: CodeMap, ids: ReadonlySet<string>): CodeMap {
  const nodes = map.nodes.filter((n) => !ids.has(n.id));
  const kept = new Set(nodes.map((n) => n.id));
  return { ...map, nodes, edges: map.edges.filter((e) => !ids.has(e.id) && kept.has(e.from) && kept.has(e.to)) };
}

/** Items whose id already exists replace it, new ids are added, and `remove` drops ids. The rest stays as it was. */
export type MapPatch = { nodes?: unknown[]; edges?: unknown[]; remove?: readonly string[] };

export function patchMap(map: CodeMap, patch: MapPatch): ParseResult {
  const base = removeFromMap(map, new Set(patch.remove ?? []));
  const upsert = (list: readonly { id: string }[], items: readonly unknown[] = []) => {
    const out: unknown[] = [...list];
    for (const item of items) {
      const id = item && typeof item === 'object' ? (item as { id?: unknown }).id : undefined;
      const at = typeof id === 'string' ? out.findIndex((x) => (x as { id: string }).id === id) : -1;
      if (at >= 0) out[at] = item;
      else out.push(item);
    }
    return out;
  };
  return parseMap({ ...base, nodes: upsert(base.nodes, patch.nodes), edges: upsert(base.edges, patch.edges) });
}

/** A short, file-safe id for a flow from what they typed. */
export function slugify(question: string): string {
  const slug = question
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .split('-')
    .filter((w) => !['what', 'happens', 'when', 'the', 'a', 'an', 'does', 'do', 'how', 'is', 'are', 'it', 'go', 'out'].includes(w))
    .slice(0, 6)
    .join('-');
  return slug || 'flow';
}
