// After a question on the map changed the code and built some of the map's proposals: the agent that built them
// updates the map to the code as it is now. What was built stops being a proposal and cites the new code (a removal
// becomes `removed`), and `since` is pinned to the commit from before the question, so the checker marks what is new,
// changed or gone, and Before / After compares the two. What isn't built yet stays proposed. One request with up to
// `repairs` rounds on the same session, like the maker's; the best-checked result wins, and a result that can't be
// used leaves the map as it was.
import { check, settledProposals, type CheckReport, type CodeMap } from '@illuminate/core';
import type { Agent, Progress } from './agent';
import { applyPatch, type Status } from './maker';
import { builtPrompt, evidenceRepairPrompt, patchRepairPrompt } from './prompts';
import { MAP_PATCH_SCHEMA } from './schemas';

/** A proposal that was pending in `before` and is done in `after`: the code now has it. */
export type Built = { id: string; what: 'box' | 'arrow'; kind: 'add' | 'change' | 'remove' };

export function builtBetween(before: CheckReport, after: CheckReport): Built[] {
  const of = (what: 'box' | 'arrow', was: CheckReport['nodes'], now: CheckReport['nodes']): Built[] =>
    Object.entries(now).flatMap(([id, c]) => (c.proposal?.state === 'done' && was[id]?.proposal?.state === 'pending' ? [{ id, what, kind: c.proposal.kind }] : []));
  return [...of('box', before.nodes, after.nodes), ...of('arrow', before.edges, after.edges)];
}

export type UpdateOptions = {
  root: string;
  map: CodeMap;
  built: readonly Built[];
  /** The commit the code was at before the question (a full hash): what the map of the change compares with. */
  since: string;
  agent: Agent;
  /** The session that answered the question (and made the change), continued so it knows what it did. */
  session: string | null;
  model?: string;
  repairs?: number;
  onProgress?: (p: Progress | Status) => void;
  signal?: AbortSignal;
};
export type UpdateResult = { map: CodeMap; report: CheckReport; sessionId: string | null; cost: number };

/** What the check sends back: claims it couldn't confirm, and proposals still drawn as proposals that the code has. */
const off = (r: CheckReport) => r.summary.unconfirmed + settledProposals(r).length;

export async function updateToBuilt(o: UpdateOptions): Promise<UpdateResult | null> {
  const since = o.map.since ?? o.since;
  const run = (prompt: string, resume: string | null) =>
    o.agent({ prompt, label: `Updating the map "${o.map.question}" to the code you changed`, schema: MAP_PATCH_SCHEMA, cwd: o.root, resume, model: o.model, onProgress: o.onProgress, signal: o.signal });
  let res = await run(builtPrompt(o.map, o.built, since), o.session);
  let cost = res.cost ?? 0;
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
