// How a flow is saved: the app's screens and how a person gets from one to the next, each with the lines of code it was
// read from. The agent writes it, the checker verifies it, the page draws it. This is the one-way door: files saved by
// earlier versions have to keep opening. What the checker finds is never part of it: that is computed from the code
// every time.
//
// It is the shape the original illuminate saves maps of the code in (boxes in areas, with arrows), and stays that way so
// flows made with it still open. A flow is all in one area, and its boxes are screens. What only a map of the code has
// is dropped as a file is read.
import { z } from 'zod';

const Id = z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/, 'ids use letters, digits, _ . : - (at most 64)');

/** A line of code that backs a claim. `text` must appear on that line (whitespace-insensitive) or within a few lines of it. */
export const Evidence = z.object({
  file: z.string().min(1),
  line: z.number().int().positive(),
  text: z.string().min(1).max(400),
});

/** A picture of the running app that illuminate took itself: its id under `.illuminate/screens/`. */
export const Screen = z.object({ kind: z.literal('capture'), capture: Id });

export const Area = z.object({ id: Id, label: z.string().min(1).max(40) });

/** The way through that a screen or arrow is on, off the main one ("Payment fails"). None is the way most people go. */
export const Branch = z.string().min(1).max(60).regex(/\S/, 'a branch is named in words');

export const Node = z.object({
  id: Id,
  area: Id,
  /** Always `screen` now. Earlier flows could have a step or a choice of its own between screens. */
  kind: z.enum(['screen', 'action', 'choice']).catch('screen'),
  name: z.string().min(1).max(80),
  /** `concept`: what someone does there, in a sentence. */
  explain: z.object({ concept: z.string() }).partial().optional(),
  evidence: z.array(Evidence).min(1, 'cite at least one line of code'),
  screen: Screen.optional().catch(undefined),
  branch: Branch.optional(),
});

export const Edge = z.object({
  id: Id,
  from: Id,
  to: Id,
  /** What the person does, or what happens to them ("taps Book"). */
  label: z.string().min(1).max(60),
  evidence: z.array(Evidence).min(1, 'cite at least one line of code'),
  branch: Branch.optional(),
});

export const QUESTION_MAX = 300;

export const CodeMap = z.object({
  version: z.literal(1),
  /** What the person asked to work on. */
  question: z.string().min(1).max(QUESTION_MAX),
  view: z.literal('journey').catch('journey'),
  areas: z.array(Area).min(1),
  /** None when the app doesn't have what they asked for yet. */
  nodes: z.array(Node),
  edges: z.array(Edge).default([]),
});

export type Evidence = z.output<typeof Evidence>;
export type MapNode = z.output<typeof Node>;
export type MapEdge = z.output<typeof Edge>;
export type CodeMap = z.output<typeof CodeMap>;

export type ParseResult = { ok: true; map: CodeMap } | { ok: false; problems: string[] };

/** A repo-relative path that can't climb out of the repo: no absolute paths, no `..`, no backslashes. */
export function isSafeRelativePath(path: string): boolean {
  if (!path || path.startsWith('/') || path.includes('\\') || /^[A-Za-z]:/.test(path)) return false;
  return path.split('/').every((seg) => seg !== '..' && seg !== '');
}

/** Validates shape, then references: unique ids, arrows between screens there are, and files inside the project. */
export function parseMap(input: unknown): ParseResult {
  const parsed = CodeMap.safeParse(input);
  if (!parsed.success) return { ok: false, problems: parsed.error.issues.map((i) => `${i.path.join('.') || '(flow)'}: ${i.message}`) };
  const map = parsed.data;
  const problems: string[] = [];
  const ids = (kind: string, items: readonly { id: string }[]) => {
    const seen = new Set<string>();
    for (const { id } of items) {
      if (seen.has(id)) problems.push(`${kind} id "${id}" is used twice`);
      seen.add(id);
    }
    return seen;
  };
  const areas = ids('area', map.areas);
  const nodes = ids('screen', map.nodes);
  ids('arrow', map.edges);
  const inside = (where: string, evidence: readonly Evidence[]) => {
    for (const e of evidence) if (!isSafeRelativePath(e.file)) problems.push(`${where}: evidence file "${e.file}" must be a path inside the repo`);
  };
  for (const n of map.nodes) {
    if (!areas.has(n.area)) problems.push(`screen "${n.id}": unknown area "${n.area}"`);
    inside(`screen "${n.id}"`, n.evidence);
  }
  for (const e of map.edges) {
    for (const end of [e.from, e.to]) if (!nodes.has(end)) problems.push(`arrow "${e.id}": there is no screen "${end}"`);
    inside(`arrow "${e.id}"`, e.evidence);
  }
  return problems.length ? { ok: false, problems } : { ok: true, map };
}
