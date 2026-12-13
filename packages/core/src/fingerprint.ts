// A fingerprint of the code each box is about, so while an agent changes the code, the map can say which boxes it has
// actually changed, not every box that points into a file it touched (a big file with a few edits lit the whole map).
// A box is about its functions (`functionsOf`, the same the checker uses): their fingerprint is the facts' hash of each
// one's body. A box that cites lines outside any function goes by the text around each cited line. Nothing is stored:
// the server keeps these in memory for the length of a question.
import { createHash } from 'node:crypto';
import { DEFAULT_LINE_WINDOW, checkEvidence, functionsOf, sidesOf } from './check';
import type { CodeMap } from './format';

const hash = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 16);

/** Each box's fingerprint, by id. Only `ids` when given. Proposed additions cite no code, so they have none. */
export function fingerprints(map: CodeMap, root: string, ids?: ReadonlySet<string>): Record<string, string> {
  const { now } = sidesOf({}, root);
  const out: Record<string, string> = {};
  for (const n of map.nodes) {
    if ((ids && !ids.has(n.id)) || n.proposed?.kind === 'add' || n.removed) continue;
    const parts = functionsOf(now, n).map((id) => {
      const file = id.slice(0, id.indexOf('#'));
      return now.facts.get(file)?.symbols.find((s) => s.id === id)?.bodyHash ?? `gone ${id}`;
    });
    if (!parts.length) {
      for (const e of n.evidence) {
        const c = checkEvidence(now.repo, e, DEFAULT_LINE_WINDOW);
        const text = now.repo.text(e.file);
        if (!c.ok || c.foundAt === null || text === null) { parts.push(`gone ${e.file}`); continue; }
        const lines = text.split('\n');
        parts.push(hash(lines.slice(Math.max(0, c.foundAt - 4), c.foundAt + 3).join('\n')));
      }
    }
    out[n.id] = parts.join(' ');
  }
  return out;
}

/** The boxes whose code differs from `before` (boxes `before` doesn't have are new, and left out). */
export function changedBoxes(map: CodeMap, root: string, before: Readonly<Record<string, string>>, among: ReadonlySet<string>): string[] {
  const now = fingerprints(map, root, among);
  return Object.keys(now).filter((id) => id in before && before[id] !== now[id]);
}
