// After a question on a map with proposals changed the code: the agent that changed it updates the map to the code as it
// is now. What it built stops being a proposal and cites the new code (a removal becomes `removed`), and `since` is
// pinned to the commit from before the question, so the checker marks what is new, changed or gone, and Before / After
// compares the two. What isn't built stays proposed. The agent says what it built, not the checker: much of a plan
// can't be seen built from the code (an arrow between screens, a function named differently than planned), so what the
// checker sees is only a hint. One request with up to `repairs` rounds on the same session, like the maker's; the
// best-checked result wins, and a result that can't be used leaves the map as it was.
import { check, settledProposals, type CheckReport, type CodeMap } from '@illuminate/core';
import type { Agent, Progress } from './agent';
import { applyPatch, type Status } from './maker';
import { builtPrompt, evidenceRepairPrompt, patchRepairPrompt } from './prompts';
import { MAP_PATCH_SCHEMA } from './schemas';

export type UpdateOptions = {
  root: string;
  map: CodeMap;
  /** The files written while the agent worked (`writtenBetween` in git.ts). */
  written: readonly string[];
  /** The commit the code was at before the question (a full hash): what the map of the change compares with. */
  since: string;
  agent: Agent;
  /** The session that made the change, continued so it knows what it did. */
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
  let res = await run(builtPrompt(o.map, check(o.map, o.root), o.written, since), o.session);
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
