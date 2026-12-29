// After a small change to a screen, the lines its box cites have often been reworded: "Book" is now "Reserve", and the
// citation no longer matches. Nothing about the flow changed, so no model is asked: each citation that no longer checks
// out is moved to the line that now stands where the old one stood, found by comparing the file before and after. The
// checker then decides as always; what still doesn't check out is the agent's to redraw (ux.ts).
import type { CodeMap, MapEdge, MapNode } from '@illuminate/core';

type Cited = MapNode['evidence'][number];
const flat = (s: string) => s.replace(/\s+/g, ' ').trim();

/** For each line before, the line it is now, or null when it was changed or taken out (longest common run of lines). */
function linesNow(before: readonly string[], after: readonly string[]): (number | null)[] {
  const out: (number | null)[] = before.map(() => null);
  let top = 0;
  while (top < before.length && top < after.length && before[top] === after[top]) out[top] = top++;
  let end = 0;
  while (end < before.length - top && end < after.length - top && before[before.length - 1 - end] === after[after.length - 1 - end]) {
    out[before.length - 1 - end] = after.length - 1 - end;
    end++;
  }
  const a = before.slice(top, before.length - end);
  const b = after.slice(top, after.length - end);
  if (!a.length || !b.length || a.length * b.length > 4_000_000) return out;
  const w = b.length + 1;
  const len = new Uint32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) {
    len[i * w + j] = a[i] === b[j] ? len[(i + 1) * w + j + 1]! + 1 : Math.max(len[(i + 1) * w + j]!, len[i * w + j + 1]!);
  }
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) out[top + i++] = top + j++;
    else if (len[(i + 1) * w + j]! >= len[i * w + j + 1]!) i++;
    else j++;
  }
  return out;
}

const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9_]+/g) ?? []);
const alike = (a: string, b: string) => {
  const x = words(a);
  const y = words(b);
  const both = [...x].filter((t) => y.has(t)).length;
  return both / Math.max(1, x.size + y.size - both);
};

/** Where a cited line is now, or null when nothing stands in its place. */
export function movedTo(e: Cited, beforeText: string, afterText: string): Cited | null {
  const before = beforeText.split('\n');
  const after = afterText.split('\n');
  const want = flat(e.text);
  const holds = before.flatMap((l, i) => (flat(l).includes(want) ? [i] : []));
  const from = holds.sort((a, b) => Math.abs(a - e.line + 1) - Math.abs(b - e.line + 1))[0];
  if (from === undefined) return null;
  const now = linesNow(before, after);
  const at = (i: number): Cited | null => (flat(after[i] ?? '') ? { file: e.file, line: i + 1, text: flat(after[i]!).slice(0, 400) } : null);
  if (now[from] !== null) return { ...e, line: now[from]! + 1 };
  // Changed: of the lines now between the same unchanged neighbours, the one most like it.
  let up = from - 1;
  while (up >= 0 && now[up] === null) up--;
  let down = from + 1;
  while (down < before.length && now[down] === null) down++;
  const first = up < 0 ? 0 : now[up]! + 1;
  const last = down >= before.length ? after.length - 1 : now[down]! - 1;
  let best: { i: number; score: number } | null = null;
  for (let i = first; i <= last; i++) {
    const score = alike(before[from]!, after[i]!) - Math.abs(i - first - (from - up - 1)) * 0.001;
    if (flat(after[i]!) && (!best || score > best.score)) best = { i, score };
  }
  return best && best.score > 0.2 ? at(best.i) : null;
}

/** The flow with the citations of `off` (screens and arrows that no longer check out) moved to where those lines are now. */
export function reanchor(map: CodeMap, off: ReadonlySet<string>, before: (file: string) => string | null, now: (file: string) => string | null): CodeMap {
  const move = <T extends MapNode | MapEdge>(x: T): T => {
    if (!off.has(x.id)) return x;
    return { ...x, evidence: x.evidence.map((e) => {
      const was = before(e.file);
      const is = now(e.file);
      return was === null || is === null || was === is ? e : movedTo(e, was, is) ?? e;
    }) };
  };
  return { ...map, nodes: map.nodes.map(move), edges: map.edges.map(move) };
}
