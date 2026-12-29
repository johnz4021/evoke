// Finding a flow: a head start from the code facts, the agent explores and returns the screens and the arrows between
// them, the checker re-reads the code, and the agent gets up to `repairs` chances to put right what didn't check out. A
// repair returns only the changes. The best attempt wins. A flow is saved in an older,
// wider shape (core's format.ts); the agent never sees that.
import { check, parseMap, patchMap, type CheckReport, type CodeMap, type ParseResult } from '@evoke/core';
import type { Agent, Progress } from './agent';
import { headStart } from './hints';
import type { Attached } from './images';
import { evidenceRepairPrompt, flowPrompt, patchRepairPrompt, shapeRepairPrompt } from './prompts';
import { FLOW_PATCH_SCHEMA, FLOW_SCHEMA, RawFlowPatch, WrittenFlow, type WrittenArrow, type WrittenScreen } from './schemas';

export type Status = { kind: 'status'; text: string };
export type FlowOptions = {
  root: string;
  /** What the flow is of, short enough to keep. */
  question: string;
  /** All of what they typed, when that is more. */
  typed?: string;
  /** The pictures that came with it. */
  images?: readonly Attached[];
  agent: Agent;
  model?: string;
  repairs?: number;
  /** Who does the work, as the progress names them (default "Claude"). */
  agentName?: string;
  onProgress?: (p: Progress | Status) => void;
  signal?: AbortSignal;
};
export type FlowMade = { map: CodeMap; report: CheckReport; sessionId: string | null; cost: number; rounds: number; /** What it is called. */ title?: string; /** What they typed asks for more than to see it. */ asks?: boolean };

/** The flow of something the app doesn't have yet: nothing is in the code, so nothing is on it. */
export const emptyFlow = (question: string): CodeMap => ({ version: 1, question, view: 'journey', areas: [{ id: 'app', label: 'The app' }], nodes: [], edges: [] });

const nodeOf = (s: WrittenScreen, area: string) => ({ id: s.id, area, kind: 'screen', name: s.name, explain: { concept: s.about }, ...(s.branch ? { branch: s.branch } : {}), evidence: s.evidence });
const edgeOf = (a: WrittenArrow) => ({ id: a.id, from: a.from, to: a.to, label: a.label, ...(a.branch ? { branch: a.branch } : {}), evidence: a.evidence });
const problemsOf = (issues: readonly { path: PropertyKey[]; message: string }[]) => issues.slice(0, 12).map((i) => `${i.path.join('.') || '(output)'}: ${i.message}`);

/** The flow of a map as the agent writes one. */
export const written = (map: CodeMap) => ({
  screens: map.nodes.map((n) => ({ id: n.id, name: n.name, about: n.explain?.concept ?? '', ...(n.branch ? { branch: n.branch } : {}), evidence: n.evidence })),
  arrows: map.edges.map((e) => ({ id: e.id, from: e.from, to: e.to, label: e.label, ...(e.branch ? { branch: e.branch } : {}), evidence: e.evidence })),
});

/** The agent's changes applied to the flow they're for, or what stops them from applying. */
export function applyPatch(map: CodeMap, output: unknown): ParseResult {
  const raw = RawFlowPatch.safeParse(output);
  if (!raw.success) return { ok: false, problems: problemsOf(raw.error.issues) };
  const area = (id: string) => map.nodes.find((n) => n.id === id)?.area ?? map.areas[0]!.id;
  return patchMap(map, { nodes: raw.data.screens.map((s) => nodeOf(s, area(s.id))), edges: raw.data.arrows.map(edgeOf), remove: raw.data.remove });
}

export async function makeFlow(o: FlowOptions): Promise<FlowMade> {
  const status = (text: string) => o.onProgress?.({ kind: 'status', text });
  const who = o.agentName ?? 'Claude';
  status('Looking over the code');
  const start = await headStart(o.root);
  status(`${who} is finding the screens`);
  const run = (prompt: string, resume: string | null, schema: Record<string, unknown>) =>
    o.agent({ prompt, label: `Finding the screens of "${o.question}"`, schema, cwd: o.root, resume, model: o.model, onProgress: o.onProgress, signal: o.signal });

  let res = await run(flowPrompt(o.typed ?? o.question, start, o.images), null, FLOW_SCHEMA);
  const besides: { title?: string; asks?: boolean } = {};
  let cost = res.cost ?? 0;
  let rounds = 1;
  let best: { map: CodeMap; report: CheckReport } | null = null;
  let lastProblems: string[] = [];
  /** The last flow that could be read; once there is one, what comes back is changes to it. */
  let current: CodeMap | null = null;

  const read = (output: unknown): ParseResult => {
    if (current) return applyPatch(current, output);
    const raw = WrittenFlow.safeParse(output);
    if (!raw.success) return { ok: false, problems: problemsOf(raw.error.issues) };
    if (raw.data.title?.trim()) besides.title = raw.data.title.trim();
    if (raw.data.asks) besides.asks = true;
    return parseMap({ ...emptyFlow(o.question), nodes: raw.data.screens.map((s) => nodeOf(s, 'app')), edges: raw.data.arrows.map(edgeOf) });
  };

  for (let attempt = 0; ; attempt++) {
    const parsed = read(res.output);
    let repair: { prompt: string; schema: Record<string, unknown> } | null = null;
    if (!parsed.ok) {
      lastProblems = parsed.problems;
      repair = current ? { prompt: patchRepairPrompt(parsed.problems), schema: FLOW_PATCH_SCHEMA } : { prompt: shapeRepairPrompt(parsed.problems), schema: FLOW_SCHEMA };
    } else {
      current = parsed.map;
      status('Checking every screen against the code');
      const report = check(parsed.map, o.root);
      if (!best || report.summary.unconfirmed < best.report.summary.unconfirmed) best = { map: parsed.map, report };
      if (report.summary.unconfirmed) repair = { prompt: evidenceRepairPrompt(report), schema: FLOW_PATCH_SCHEMA };
    }
    if (!repair || attempt >= (o.repairs ?? 2)) break;
    status(`${who} is putting right what didn't check out`);
    res = await run(repair.prompt, res.sessionId, repair.schema);
    cost += res.cost ?? 0;
    rounds++;
  }
  if (!best) throw new Error(`${who}'s flow couldn't be read: ${lastProblems.slice(0, 5).join('; ')}`);
  return { ...best, sessionId: res.sessionId, cost, rounds, ...besides };
}
