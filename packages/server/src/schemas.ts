// What the agent must return, as JSON Schema for structured output. Output is still validated with zod after it comes
// back, and a flow with `parseMap` and the checker.
import { z } from 'zod';
import { Branch, Evidence, FrameKind, FrameSize } from '@evoke/core';
import { AppPlan } from './app-plan';

/** Keywords some structured-output validators reject; zod enforces them after the fact anyway. */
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
});

const ID = z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/, 'use letters, digits, _ . -');
/** A flow as the agent writes it: the app's screens and how a person gets from one to the next (maker.ts). */
const WrittenScreen = z.object({ id: ID, name: z.string().min(1).max(80), about: z.string().max(1000).default(''), branch: Branch.optional(), evidence: z.array(Evidence).min(1) });
const WrittenArrow = z.object({ id: ID, from: ID, to: ID, label: z.string().min(1).max(60), branch: Branch.optional(), evidence: z.array(Evidence).min(1) });
export type WrittenScreen = z.output<typeof WrittenScreen>;
export type WrittenArrow = z.output<typeof WrittenArrow>;
export const WrittenFlow = z.object({
  /** What this part of the app is called, for the page's title and the list of flows. */
  title: z.string().max(60).optional(),
  /** No screens when the app doesn't have what they asked for yet. */
  screens: z.array(WrittenScreen),
  arrows: z.array(WrittenArrow).default([]),
  /** What they typed asks for something, besides seeing these screens: it is the first thing said on the page. */
  asks: z.boolean().optional(),
});
/** Changes to a flow: corrected or new screens and arrows (complete, keyed by id), and ids to drop. */
export const RawFlowPatch = z.object({
  screens: z.array(WrittenScreen).default([]),
  arrows: z.array(WrittenArrow).default([]),
  remove: z.array(z.string()).default([]),
});

export type RawFix = z.output<typeof RawFix>;

/** The look screens share. */
const Look = z.object({ frame: FrameKind.optional(), /** The whole stylesheet. */ css: z.string().optional(), /** CSS added to the one there is. */ add: z.string().optional() });
/** What a drawing can have of its own besides its HTML: a script, and a frame and size that aren't those of the app's screens. */
const Own = { script: z.string().min(1).optional(), frame: FrameKind.optional(), size: FrameSize.optional() };
/** Changes to a drawing's HTML, and its script. `all`: everywhere it is, not only in one place. */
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
        ...Own,
      }),
    )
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
  ...Own,
};
/** The flow as it could be: every way there is in it, and the screens the app doesn't have. What differs, flow.ts works out. */
const RawFlow = z.object({
  /** How its screens look, where the app has no look of its own yet. Without one it looks like the version on show. */
  look: Look.optional(),
  /** What its frames share, by name, and what each starts as. */
  values: z.record(z.string(), z.unknown()).optional(),
  /** Where frames stand on the canvas, by id: their top left corner. Those left out, and all of them without this, go where the arrows put them. */
  at: z.record(z.string(), z.object({ x: z.number(), y: z.number() })).optional(),
  arrows: z.array(z.object({ from: z.string().min(1), to: z.string().min(1), label: z.string().max(80).optional(), branch: z.string().max(60).optional() })).default([]),
  screens: z.array(z.object({ id: ID, name: z.string().min(1).max(60), about: z.string().max(1000).default(''), branch: z.string().max(60).optional(), ...Drawing })).default([]),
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
/** Which drawings the agent wants to see (`evoke_look`). */
export const RawLook = z.object({
  version: z.string().optional(),
  screens: z.array(z.string()).optional(),
  /** What to do in them first, as a person would, one after the other (look.ts). */
  do: z.array(z.object({
    screen: z.string().optional(),
    click: z.string().optional(),
    drag: z.string().optional(), to: z.string().optional(), by: z.tuple([z.number(), z.number()]).optional(),
    type: z.string().max(500).optional(),
    key: z.string().max(20).optional(), hold: z.number().min(0).max(5000).optional(),
    set: z.record(z.string(), z.unknown()).optional(),
    wait: z.number().min(0).max(10_000).optional(),
    see: z.boolean().optional(),
  })).max(30).optional(),
});
export type LookStep = NonNullable<z.output<typeof RawLook>['do']>[number];
export const RawVersions = z.array(RawVersion).min(1).max(6);
/** What a message on the design page comes back with: the reply, and whatever was drawn or changed for it. */
const DesignReply = z.object({
  concept: z.string().min(1),
  versions: z.array(RawVersion).max(6).optional(),
  /** What looks different now that the code was changed. */
  drawings: RawDrawings.optional(),
  /** The code now has other screens, or other ways between them; or the name of the version of the flow that was built. */
  flow: z.union([z.boolean(), z.string().min(1)]).optional(),
  /** What this page is about, in a few words, where it has no title yet. */
  title: z.string().max(60).optional(),
  /** Another part of the app they want to work on: a flow of its own, there already (`id`) or to be made (`what`). */
  another: z.object({ id: z.string().min(1).optional(), what: z.string().min(1).max(4000).optional() }).optional(),
});
export const RawDesignReport = DesignReply;
/** The same where the agent can't edit files: it writes the change down. */
export const RawDesignFix = DesignReply.extend({ edits: RawFix.shape.edits, creates: RawFix.shape.creates });

export const FLOW_SCHEMA = toSchema(WrittenFlow);
export const FLOW_PATCH_SCHEMA = toSchema(RawFlowPatch);
export const APP_PLAN_SCHEMA = toSchema(AppPlan);
export const DRAWINGS_SCHEMA = toSchema(RawDrawings);
export const DESIGN_REPORT_SCHEMA = toSchema(RawDesignReport);
export const DESIGN_FIX_SCHEMA = toSchema(RawDesignFix);

/** The zod schema behind each output schema, to validate output that didn't come through structured output (the channel). */
const VALIDATORS = new Map<Record<string, unknown>, z.ZodType>([
  [FLOW_SCHEMA, WrittenFlow],
  [FLOW_PATCH_SCHEMA, RawFlowPatch],
  [APP_PLAN_SCHEMA, AppPlan],
  [DRAWINGS_SCHEMA, RawDrawings],
  [DESIGN_REPORT_SCHEMA, RawDesignReport],
  [DESIGN_FIX_SCHEMA, RawDesignFix],
]);
export const validatorFor = (schema: Record<string, unknown>): z.ZodType | null => VALIDATORS.get(schema) ?? null;
