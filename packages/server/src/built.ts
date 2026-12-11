// After a question on a map with proposals changed the code: the agent that changed it updates the map to the code as it
// is now. What it built stops being a proposal and cites the new code (a removal becomes `removed`), and `since` is
// pinned to the commit from before the question, so the checker marks what is new, changed or gone, and Before / After
// compares the two. What isn't built stays proposed. The agent says what it built, not the checker: much of a plan
// can't be seen built from the code (an arrow between screens, a function named differently than planned), so what the
// checker sees is only a hint. One request with up to `repairs` rounds on the same session, like the maker's; the
// best-checked result wins, and a result that can't be used leaves the map as it was. So does an empty first reply: the
// agent says it built nothing on the map (the files written were something else: an editor's autosave, a formatter, the
// person's own edits), and the map must not turn into a map of a change that never happened.
import { check, settledProposals, type CheckReport, type CodeMap } from '@illuminate/core';
import type { Agent, Progress } from './agent';
import type { MapMeta } from './store';
import { applyPatch, type Status } from './maker';
import { builtPrompt, evidenceRepairPrompt, patchRepairPrompt } from './prompts';
import { MAP_PATCH_SCHEMA, RawMapPatch } from './schemas';

export type UpdateOptions = {
  root: string;
  map: CodeMap;
  /** The files written while the agent worked (`writtenBetween` in git.ts). */
  written: readonly string[];
  /** The commit the code was at before the question (a full hash): what the map of the change compares with. */
  since: string;
  agent: Agent;
  /** On a related map: the question, asked on another map, whose work may have built some of this one's plan. */
  askedOn?: string;
  /** The session that made the change, continued so it knows what it did. */
  session: string | null;
  model?: string;
  repairs?: number;
  onProgress?: (p: Progress | Status) => void;
  signal?: AbortSignal;
};
export type UpdateResult =
  | { map: CodeMap; report: CheckReport; sessionId: string | null; cost: number }
  /** The agent changed nothing on the map: nothing it wrote is part of it. */
  | { nothingBuilt: true; sessionId: string | null; cost: number };

/** A reply that changes nothing on the map. */
function emptyPatch(output: unknown): boolean {
  const raw = RawMapPatch.safeParse(output);
  if (!raw.success) return false;
  const p = raw.data;
  return !p.areas.length && !p.nodes.length && !p.edges.length && !p.absences.length && !p.remove.length;
}

/**
 * The maps related to one: every map linked to it through what grew from what (`meta.parent`, either way, however many
 * steps), not counting itself. A question on one of them that builds code may build what another proposed.
 */
export function familyOf(id: string, maps: readonly MapMeta[]): string[] {
  const seen = new Set([id]);
  const queue = [id];
  while (queue.length) {
    const at = queue.shift()!;
    for (const m of maps) {
      const linked = m.parent?.mapId === at || (m.id !== at && maps.find((x) => x.id === at)?.parent?.mapId === m.id);
      if (linked && !seen.has(m.id)) { seen.add(m.id); queue.push(m.id); }
    }
  }
  seen.delete(id);
  return [...seen].sort();
}

/** The files a map cites: its evidence, and the file of each box's function (where a proposed one would go). */
export function citedFiles(map: CodeMap): Set<string> {
  const files = new Set<string>();
  for (const x of [...map.nodes, ...map.edges]) for (const e of x.evidence) files.add(e.file);
  for (const n of map.nodes) if (n.symbol) files.add(n.symbol.split('#')[0]!);
  return files;
}

/**
 * Whether code written for a question on another map may have built some of this map's plan: one of its proposals
 * the code didn't have before now checks as done, or a file it cites was written. Only a hint, like the checker's
 * view of each proposal: the agent that built it says what it built, and an empty reply leaves the map as it was.
 */
export function mayHaveBuilt(map: CodeMap, root: string, pendingBefore: number, written: readonly string[]): boolean {
  if (check(map, root).summary.proposals.pending < pendingBefore) return true;
  const cited = citedFiles(map);
  return written.some((f) => cited.has(f));
}

/** What the check sends back: claims it couldn't confirm, and proposals still drawn as proposals that the code has. */
const off = (r: CheckReport) => r.summary.unconfirmed + settledProposals(r).length;

export async function updateToBuilt(o: UpdateOptions): Promise<UpdateResult | null> {
  const since = o.map.since ?? o.since;
  const run = (prompt: string, resume: string | null) =>
    o.agent({ prompt, label: `Updating the map "${o.map.question}" to the code you changed`, schema: MAP_PATCH_SCHEMA, cwd: o.root, resume, model: o.model, onProgress: o.onProgress, signal: o.signal });
  let res = await run(builtPrompt(o.map, check(o.map, o.root), o.written, since, o.askedOn), o.session);
  let cost = res.cost ?? 0;
  if (emptyPatch(res.output)) return { nothingBuilt: true, sessionId: res.sessionId, cost };
  let best: { map: CodeMap; report: CheckReport } | null = null;
  for (let attempt = 0; ; attempt++) {
    const parsed = applyPatch(o.map, res.output);
    let repair: string | null = null;
    if (!parsed.ok) repair = patchRepairPrompt(parsed.problems);
    else {
      const map: CodeMap = { ...parsed.map, since };
      const report = check(map, o.root);
      if (!best || off(report) < off(best.report)) best = { map, report };
      if (off(report) > 0) repair = evidenceRepairPrompt(report);
    }
    if (!repair || attempt >= (o.repairs ?? 2)) break;
    o.onProgress?.({ kind: 'status', text: 'Fixing what didn\'t check out' });
    res = await run(repair, res.sessionId);
    cost += res.cost ?? 0;
  }
  return best && { ...best, sessionId: res.sessionId, cost };
}
