// What the model must return, as JSON Schema for structured output. Derived from the map format's zod schemas, so the
// two can't drift. Output is still validated with zod (and the map with `parseMap`) after it comes back.
import { z } from 'zod';
import { Absence, Area, Branch, CodeMap, Edge, Evidence, FrameKind, Node, Page, Proposal, Screen } from '@illuminate/core';
import { AppPlan } from './app-plan';

/** Keywords some structured-output validators reject; zod and `parseMap` enforce them after the fact anyway. */
const STRIP = new Set(['$schema', '$id', 'pattern', 'default', 'format']);

function sanitize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitize);
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) if (!STRIP.has(k)) out[k] = sanitize(v);
  return out;
}

export function toSchema(schema: z.ZodType): Record<string, unknown> {
  return sanitize(z.toJSONSchema(schema, { io: 'input' })) as Record<string, unknown>;
}

export const RawFix = z.object({
  summary: z.string().min(1).max(600),
  /** Exact-text replacements: `find` is copied from the file and occurs exactly once. */
  edits: z.array(z.object({ file: z.string().min(1), find: z.string().min(1), replace: z.string() })).max(12).default([]),
  creates: z.array(z.object({ file: z.string().min(1), content: z.string() })).max(6).default([]),
  /** The connection the fix creates between two boxes; `evidenceText` must appear in the new code. */
  connects: z
    .object({ from: z.string(), to: z.string(), label: z.string().min(1).max(60), evidenceFile: z.string().min(1), evidenceText: z.string().min(1).max(200) })
    .optional(),
});

/**
 * A line of code an answer points at: a citation like any other (`text` is on that line), with what the answer says
 * about it. The checker decides whether it is shown.
 */
export const RawNote = Evidence.extend({ note: z.string().min(1).max(300) });

/**
 * A box as Claude writes it: the map format's node, but only the plain explanation. The format still allows `how` and
 * `code` (older maps have them), but the map shows the code itself, so Claude isn't asked for them.
 */
const WrittenNode = Node.extend({ explain: z.object({ concept: z.string() }).partial().optional() });

/** The map as Claude writes it (see `WrittenNode`); read back with `parseMap` against the full format. */
const WrittenMap = CodeMap.extend({ nodes: z.array(WrittenNode).min(1) });
/** The flow of a design page: no screens when the app doesn't have what they asked for yet. */
const WrittenFlow = CodeMap.extend({
  nodes: z.array(WrittenNode),
  /** What this part of the app is called, for the page's title and the list of flows. */
  title: z.string().max(60).optional(),
  /** What they typed asks for something, besides seeing these screens: it is the first thing said on the page. */
  asks: z.boolean().optional(),
});

export const RawAnswer = z.object({
  /** The reply, as Markdown, in Claude's own voice (see `ANSWER_VOICE`); the map beside it does the drawing. */
  concept: z.string().min(1),
  /** Ids of the boxes, arrows and missing connections the answer relies on. */
  refs: z.array(z.string()).default([]),
  /** New things found while exploring, with evidence, same rules as the map. */
  add: z
    .object({ areas: z.array(Area).optional(), nodes: z.array(WrittenNode).optional(), edges: z.array(Edge).optional(), absences: z.array(Absence).optional() })
    .optional(),
  moves: z.object({ focus: z.string().optional(), highlight: z.array(z.string()).optional() }).optional(),
  /** Lines of code the answer points at, each with a note, when the question is about what the code itself says. */
  notes: z.array(RawNote).max(8).optional(),
  /** Pictures of the screen for boxes on the map (existing ones, or ones in `add`), when the question is about what the person sees. */
  screens: z.array(z.object({ node: z.string(), screen: Screen })).max(4).optional(),
  /** Boxes or arrows already on the map that a suggested change would alter or remove (new ones go in `add`, marked there). */
  propose: z.array(z.object({ id: z.string(), proposed: Proposal })).max(12).optional(),
  /**
   * Boxes and arrows already on the map that a way through this answer draws passes through, with that way's name (new
   * ones carry their own `branch`). Drawing only, like `branch`: the checker ignores it, and hiding the answer undoes it.
   */
  ways: z.array(z.object({ id: z.string(), branch: Branch })).max(24).optional(),
  /**
   * A box on the map shown as the several like things it stands for, in its place: `into` names the boxes in `add` (one
   * per kind) that take its place while the answer is shown. Drawing only; the boxes and their arrows are checked.
   */
  split: z.object({ box: z.string(), into: z.array(z.string()).min(2).max(8) }).optional(),
  fix: RawFix.optional(),
  /**
   * Only where the agent can edit (Claude Code, Codex): they asked for a change to the code, and `concept` is the short
   * acknowledgement. The agent is asked to make the change next, and reports what it changed (`RawChangeReport`).
   */
  changesCode: z.boolean().optional(),
  /** Whether Claude read any code for this answer (only labels the reply: "From the map" or "Looked in the code"). */
  readCode: z.boolean().optional(),
  /**
   * A map of its own, suggested under the answer (never instead of it): for a different part of the app, or the whole
   * inside of one box or area on this map (`box`, `area`). The code decides what it becomes: Go inside when the box or
   * area can open, else the offer of a new map, or of a saved one (`existingMap`) that already covers it.
   */
  suggest: z
    .object({
      question: z.string().min(1).max(300),
      /** A name for it, a few words, shown on its button. */
      title: z.string().min(1).max(60).optional(),
      box: z.string().optional(),
      area: z.string().optional(),
      /** Boxes on this map a new map would start from, lead on from, or go deeper into: the two maps link to each other there. */
      near: z.array(z.string()).max(6).optional(),
      existingMap: z.string().optional(),
      kind: z.enum(['flow', 'journey', 'timeline']).optional(),
    })
    .optional(),
});

/** A repair round's changes: corrected or new items (complete, keyed by id) and ids to drop. Applied with `patchMap`. */
export const RawMapPatch = z.object({
  areas: z.array(Area).default([]),
  nodes: z.array(WrittenNode).default([]),
  edges: z.array(Edge).default([]),
  absences: z.array(Absence).default([]),
  remove: z.array(z.string()).default([]),
});

export type RawFix = z.output<typeof RawFix>;
export type RawAnswer = z.output<typeof RawAnswer>;

/** After making a change asked for on the map: what was changed, for the person, and the main lines it wrote. */
export const RawChangeReport = z.object({
  concept: z.string().min(1),
  notes: z.array(RawNote).max(8).optional(),
});

/** Wireframes for boxes whose real screen couldn't be shown. */
export const RawSketches = z.object({
  pages: z.array(Page).max(14).default([]),
  screens: z.array(z.object({ node: z.string(), screen: Screen })).max(14).default([]),
});

/** The look screens share. */
const Look = z.object({ frame: FrameKind.optional(), /** The whole stylesheet. */ css: z.string().optional(), /** CSS added to the one there is. */ add: z.string().optional() });
/** Changes to a drawing's HTML. `all`: everywhere it is, not only in one place. */
const DrawingEdits = z.array(z.object({ find: z.string().min(1), replace: z.string(), all: z.boolean().optional() })).max(40);
/**
 * Drawings of an app's screens (drawings.ts): the look they share, and each screen as HTML, or changes to the HTML it
 * has. What may be in them is checked in core (drawing.ts).
 */
export const RawDrawings = z.object({
  look: Look.optional(),
  screens: z
    .array(
      z.object({
        screen: z.string().min(1),
        /** Starts from a version drawn earlier (`RawVersion`), by its name, instead of the drawing there is. */
        from: z.string().min(1).optional(),
        html: z.string().min(1).optional(),
        edits: DrawingEdits.optional(),
        files: z.array(z.string().min(1)).max(30).optional(),
        light: z.boolean().optional(),
      }),
    )
    .max(16)
    .default([]),
});
export type RawDrawings = z.output<typeof RawDrawings>;
/** How something is drawn: whole, or as changes to another drawing. */
const Drawing = {
  /** Another version's name, to start from that one instead of the screen as it is drawn. */
  from: z.string().min(1).optional(),
  html: z.string().min(1).optional(),
  edits: DrawingEdits.optional(),
  css: z.string().optional(),
  light: z.boolean().optional(),
};
/** The flow as it could be: every way there is in it, and the screens the app doesn't have. What differs, flow.ts works out. */
const RawFlow = z.object({
  /** How its screens look, where the app has no look of its own yet. Without one it looks like the version on show. */
  look: Look.optional(),
  arrows: z.array(z.object({ from: z.string().min(1), to: z.string().min(1), label: z.string().max(80).optional(), branch: z.string().max(60).optional() })).min(1).max(80),
  screens: z.array(z.object({ id: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/, 'use letters, digits, _ . -'), name: z.string().min(1).max(60), about: z.string().max(1000).default(''), branch: z.string().max(60).optional(), ...Drawing })).max(12).default([]),
});
/** A screen, or the flow, as it could be, drawn to be looked at: nothing of it is in the code. */
export const RawVersion = z.object({
  name: z.string().min(1).max(40),
  /** It is a version of the flow, not of a screen. */
  flow: RawFlow.optional(),
  /** The screen it is a version of; left out for one the app doesn't have. */
  screen: z.string().min(1).optional(),
  ...Drawing,
});
export type RawVersion = z.output<typeof RawVersion>;
export const RawVersions = z.array(RawVersion).min(1).max(6);
/** What a message on the design page comes back with: the reply, and whatever was drawn or changed for it. */
const DesignReply = z.object({
  concept: z.string().min(1),
  versions: z.array(RawVersion).max(6).optional(),
  /** What looks different now that the code was changed. */
  drawings: RawDrawings.optional(),
  /** The code now has other screens, or other ways between them; or the name of the version of the flow that was built. */
  flow: z.union([z.boolean(), z.string().min(1)]).optional(),
  /** Another part of the app they want to work on: a flow of its own, there already (`id`) or to be made (`what`). */
  /** What this page is about, in a few words, where it has no title yet. */
  title: z.string().max(60).optional(),
  another: z.object({ id: z.string().min(1).optional(), what: z.string().min(1).max(4000).optional() }).optional(),
});
export const RawDesignReport = DesignReply;
/** The same where the agent can't edit files: it writes the change down. */
export const RawDesignFix = DesignReply.extend({ edits: RawFix.shape.edits, creates: RawFix.shape.creates });

export const MAP_SCHEMA = toSchema(WrittenMap);
export const DESIGN_MAP_SCHEMA = toSchema(WrittenFlow);
export const MAP_PATCH_SCHEMA = toSchema(RawMapPatch);
export const ANSWER_SCHEMA = toSchema(RawAnswer);
export const CHANGE_REPORT_SCHEMA = toSchema(RawChangeReport);
export const APP_PLAN_SCHEMA = toSchema(AppPlan);
export const SKETCHES_SCHEMA = toSchema(RawSketches);
export const FIX_SCHEMA = toSchema(RawFix);
export const DRAWINGS_SCHEMA = toSchema(RawDrawings);
export const DESIGN_REPORT_SCHEMA = toSchema(RawDesignReport);
export const DESIGN_FIX_SCHEMA = toSchema(RawDesignFix);

/** The zod schema behind each output schema, to validate output that didn't come through structured output (the channel). */
const VALIDATORS = new Map<Record<string, unknown>, z.ZodType>([
  [MAP_SCHEMA, WrittenMap],
  [DESIGN_MAP_SCHEMA, WrittenFlow],
  [MAP_PATCH_SCHEMA, RawMapPatch],
  [ANSWER_SCHEMA, RawAnswer],
  [CHANGE_REPORT_SCHEMA, RawChangeReport],
  [APP_PLAN_SCHEMA, AppPlan],
  [SKETCHES_SCHEMA, RawSketches],
  [FIX_SCHEMA, RawFix],
  [DRAWINGS_SCHEMA, RawDrawings],
  [DESIGN_REPORT_SCHEMA, RawDesignReport],
  [DESIGN_FIX_SCHEMA, RawDesignFix],
]);
export const validatorFor = (schema: Record<string, unknown>): z.ZodType | null => VALIDATORS.get(schema) ?? null;
