// The checker: decides which screens and arrows of a flow the code actually backs. It reads the project and never writes.
// One function, used everywhere a flow reaches a person: when it is made, after a change to the code, and whenever it is
// opened. No model calls.
import { squash } from '@illuminate/facts';
import type { CodeMap, Evidence } from './format';
import { createRepoReader, type RepoReader } from './repo';
import { checkScreen, type ScreenCheck } from './screens';

export type EvidenceCheck = { file: string; line: number; ok: boolean; foundAt: number | null; reason: string | null };
/** Whether every line it cites is there. */
export type ClaimCheck = { status: 'confirmed' | 'unconfirmed'; evidence: EvidenceCheck[]; reasons: string[] };
export type CheckReport = {
  /** By a screen's id. */
  nodes: Record<string, ClaimCheck>;
  /** By an arrow's id. */
  edges: Record<string, ClaimCheck>;
  /** By a screen's id, for those with a picture of the running app. Not counted: one that fails is simply not shown. */
  screens: Record<string, ScreenCheck>;
  summary: { claims: number; confirmed: number; unconfirmed: number };
};

/** How far a cited line may have moved and still count. */
const LINE_WINDOW = 3;
const short = (text: string) => (text.length > 60 ? `${text.slice(0, 57)}…` : text);

export function check(map: CodeMap, root: string): CheckReport {
  const repo = createRepoReader(root);
  const of = (items: readonly { id: string; evidence: readonly Evidence[] }[]): Record<string, ClaimCheck> =>
    Object.fromEntries(items.map((x) => {
      const evidence = x.evidence.map((e) => checkEvidence(repo, e));
      const reasons = evidence.filter((e) => !e.ok).map((e) => `${e.file}:${e.line}: ${e.reason}`);
      return [x.id, { status: reasons.length ? 'unconfirmed' : 'confirmed', evidence, reasons }];
    }));
  const nodes = of(map.nodes);
  const edges = of(map.edges);
  const all = [...Object.values(nodes), ...Object.values(edges)];
  const confirmed = all.filter((c) => c.status === 'confirmed').length;
  return {
    nodes,
    edges,
    screens: Object.fromEntries(map.nodes.flatMap((n) => { const c = checkScreen(n, repo.root); return c ? [[n.id, c]] : []; })),
    summary: { claims: all.length, confirmed, unconfirmed: all.length - confirmed },
  };
}

/** Whether a cited line is in the code, and where: on its line, a few lines off, or the one line of the file that has its text. */
function checkEvidence(repo: RepoReader, e: Evidence): EvidenceCheck {
  const base = { file: e.file, line: e.line };
  const read = repo.read(e.file);
  if (!read.ok) return { ...base, ok: false, foundAt: null, reason: read.reason };
  const lines = read.text.split('\n');
  const want = squash(e.text);
  for (let d = 0; d <= LINE_WINDOW; d++) {
    for (const at of d === 0 ? [e.line] : [e.line - d, e.line + d]) {
      const line = lines[at - 1];
      if (line !== undefined && squash(line).includes(want)) return { ...base, ok: true, foundAt: at, reason: null };
    }
  }
  // Code moves (a change above it, a new import). Text that appears on exactly one line of the file is still that line.
  const hits = lines.flatMap((line, i) => (squash(line).includes(want) ? [i + 1] : []));
  if (hits.length === 1) return { ...base, ok: true, foundAt: hits[0]!, reason: null };
  const reason =
    hits.length > 1
      ? `"${short(e.text)}" isn't on line ${e.line} or near it, and appears ${hits.length} times elsewhere in the file`
      : e.line > lines.length
        ? `the file has only ${lines.length} lines`
        : `"${short(e.text)}" isn't on line ${e.line} or near it`;
  return { ...base, ok: false, foundAt: null, reason };
}
