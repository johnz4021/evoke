// A map made for design work (`meta.ux`): its page shows the app as its flow of screens, drawn from its code
// (drawings.ts), beside a conversation with the agent. Work reaches the agent from two places:
// - what the person says there (`message`), about a screen, something they clicked on it, or the whole flow. It is one
//   request, and what to do about it is the agent's own judgement, as it would be in a terminal: answer, draw versions
//   of a screen to look at, change the code, or any of these together. Nothing here sorts messages or decides for it;
//   this file only sees what came back: which files were written (then there is an Undo, and the flow and the drawings
//   are brought up to the code) and what was drawn;
// - the plan for the flow (add a screen, move one, take one out), laid over it (flow.ts) until they press Build, since
//   moving one screen can break the ones around it.
// Drawings say so when the code changed elsewhere. Where the person chose to see the running app, its pictures follow the
// code by themselves (live.ts). The flow follows it too: after a change, citations that only got new words are moved by
// code (reanchor.ts), and the agent redraws the flow only when that isn't enough, when it says the flow changed, or a
// planned change was built. The map always shows the app as it is now: no proposals, no before and after.
import * as crypto from 'node:crypto';
import type { z } from 'zod';
import { check, createRepoReader, parseMap, readCapture, type CodeMap } from '@illuminate/core';
import { drawPlannedPrompt } from './drawing-prompts';
import type { Drawings, DrawingSet, DrawingsState, Sketch } from './drawings';
import { AgentStopped, type Agent } from './agent';
import { applyFix, proposeFix } from './fixes';
import { addStep, flowOf, planLines, withPlan, type Flow, type FlowStep } from './flow';
import type { Live, LiveState } from './live';
import { applyPatch } from './maker';
import { patchRepairPrompt } from './prompts';
import { reanchor } from './reanchor';
import { DESIGN_FIX_SCHEMA, DESIGN_REPORT_SCHEMA, DRAWINGS_SCHEMA, LOOK_SCHEMA, MAP_PATCH_SCHEMA, RawDesignFix, RawDesignReport, RawDrawings, RawLook, RawVersions, type RawVersion } from './schemas';
import type { StoredMap } from './store';
import { heldThen, rememberTree, takeBack, writtenSince, type Stood, type Written } from './takeback';
import { buildPrompt, chatPrompt, lookPrompt, redrawPrompt, saidAbout, versionsAgainPrompt, type About, type PointedAt, type Turn } from './ux-prompts';

/** A screen as it could be, drawn by the agent for a message: not in the code. `screen`: null for one the app doesn't have. */
export type UxVersion = { name: string; screen: string | null; sketch: Sketch; /** The turn in which the code was made to look like it. */ built?: string };
/** One turn of the conversation on this page, oldest first: what the person said (or had built), and what came of it. */
export type UxEdit = {
  id: string;
  /** Something they said, or the planned changes to the flow, built. (`screen`: a message, as saved before there was a conversation.) */
  kind: 'message' | 'screen' | 'build';
  /** The screen that was open; null when they were looking at the flow. */
  box: string | null;
  /** The screen's name then. */
  name: string;
  on?: PointedAt;
  /** The version that was on show. */
  showing?: string;
  said: string;
  /** What they added while the agent was on it. `unheard`: it stopped before it got to it. */
  also?: { said: string; box: string | null; name: string; on?: PointedAt; showing?: string; unheard?: true }[];
  at: number;
  status: 'waiting' | 'working' | 'done' | 'failed' | 'undone';
  /** What the agent said. */
  reply?: string;
  versions?: UxVersion[];
  /** The files it changed. */
  files?: string[];
  ms?: number;
  /** The screen's picture before, to compare with. */
  before?: string;
  /** The same, where it is a drawing: its name (drawings.ts), known until illuminate stops. */
  drawnBefore?: string;
};
/** A turn as the page gets it: each version by the name its drawing is fetched by (null: it can't be shown any more). */
export type UxTurn = Omit<UxEdit, 'versions'> & { undoable: boolean; versions: { name: string; screen: string | null; v: string | null; built: boolean }[] };
export type FlowLook = { state: 'working' | 'done' | 'failed'; text: string; notes: { screen: string; text: string }[] };
export type UxState = {
  /** The app's flow as its code has it, and with the plan on it. */
  flow: Flow;
  planned: Flow;
  steps: FlowStep[];
  /** The plan in words, one line for each step. */
  lines: string[];
  edits: UxTurn[];
  /** What the plan would break, once asked. Forgotten when the plan changes. */
  look: FlowLook | null;
  live: LiveState;
  /** The screens as they are drawn; null before the first one is. */
  drawings: DrawingsState | null;
  /** The planned screens' drawings, by their step. */
  sketches: Record<string, string>;
};

/** A request that can't be done, and the HTTP status that says so. */
export class UxError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}
const MOST_EDITS = 60;
type RawReply = z.output<typeof RawDesignReport>;
const newId = (prefix: string) => `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
const short = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export type UxDeps = {
  root: string;
  agent: Agent;
  model?: string;
  /** The agent edits files itself; otherwise it writes the change down and `applyFix` makes it. */
  edits: boolean;
  store: { get(id: string): StoredMap | null; save(m: StoredMap): void };
  live: Live;
  drawings: Drawings;
  publish: (m: StoredMap) => void;
  tell: (mapId: string, state: UxState) => void;
  /** Whether other work is under way on this map (a question, its first drawing). */
  taken: (mapId: string) => boolean;
  /** Starts and ends the job the page shows, with its Stop, its permission prompts and what the agent is on. */
  begin: (mapId: string, question: string, then: Stood | null) => { signal: AbortSignal; onProgress: NonNullable<Parameters<Agent>[0]['onProgress']>; said: () => string[]; /** How many of the things said meanwhile (`pass`) it has heard. */ heard: () => number; status: (text: string) => void };
  /** Tells the agent something more about what it is on. False when it is on nothing here, or stopping. */
  pass: (mapId: string, text: string) => boolean;
  end: (mapId: string, question: string, r: { error?: string; /** More work for the agent follows straight away. */ more: boolean }) => void;
  /** Draws or pictures the screens that have nothing to show (new ones). */
  picture: (mapId: string, session: string | null, /** Drawn before, but not as they are now. */ again: readonly string[]) => boolean;
  errorText: (err: unknown, signal: AbortSignal) => string;
};

export function createUx(d: UxDeps) {
  /** What undoing each change needs. Memory only, like a fix's: after a restart, git is the way back. */
  const memory = new Map<string, { written: Written[]; map: CodeMap; steps: FlowStep[]; drawings: DrawingSet | null }>();
  /** The changes this server knows it has to make or is making; one left over from an earlier run was never finished. */
  const mine = new Set<string>();
  const looks = new Map<string, FlowLook>();
  /** One change at a time in the whole project: the agent is one, and Undo has to know whose files are whose. */
  let working: string | null = null;
  let aside = 0;
  /** The planned screens being drawn right now, by step: the latest drawing asked for, the only one that is kept. */
  const drawing = new Map<string, object>();

  const saved = (stored: StoredMap) => stored.ux ?? { steps: [], edits: [] };
  const need = (mapId: string): StoredMap => {
    const stored = d.store.get(mapId);
    if (!stored?.meta.ux) throw new UxError(404, 'No such design page.');
    return stored;
  };

  /** In the code now: built, and not undone since. */
  const isBuilt = (v: UxVersion, all: readonly UxEdit[]) => !!v.built && all.find((e) => e.id === v.built)?.status !== 'undone';

  const undoable = (stored: StoredMap, e: UxEdit): boolean => {
    const m = memory.get(e.id);
    if (!m?.written.length || (e.status !== 'done' && e.status !== 'failed')) return false;
    // A later change to the same files has to be undone first.
    const files = new Set(m.written.map((w) => w.file));
    const edits = saved(stored).edits;
    return !edits.slice(edits.findIndex((x) => x.id === e.id) + 1).some((l) => l.status !== 'undone' && l.files?.some((f) => files.has(f)));
  };

  function state(stored: StoredMap): UxState {
    const flow = flowOf(stored.map);
    // A drawing left over from an earlier run isn't being made any more.
    const { flow: planned, steps } = withPlan(flow, saved(stored).steps.map((s) => (s.kind === 'add' && s.drawn === 'working' && !drawing.has(s.id) ? { ...s, drawn: 'failed' as const } : s)));
    return {
      flow, planned, steps, lines: planLines(flow, steps),
      edits: saved(stored).edits.map((e, _, all) => {
        const lost = (e.status === 'waiting' || e.status === 'working') && !mine.has(e.id);
        return {
          ...e, ...(lost ? { status: 'failed' as const, reply: 'illuminate was closed before this was done.' } : {}), undoable: undoable(stored, e),
          versions: (e.versions ?? []).map((x) => ({ name: x.name, screen: x.screen, v: d.drawings.name(stored.meta.id, x.sketch), built: isBuilt(x, all) })),
        };
      }),
      look: looks.get(stored.meta.id) ?? null,
      live: d.live.of(stored.meta.id),
      drawings: d.drawings.state(stored.meta.id),
      sketches: Object.fromEntries(steps.flatMap((s) => {
        const v = s.kind === 'add' && s.drawing ? d.drawings.name(stored.meta.id, s.drawing) : null;
        return v ? [[s.id, v]] : [];
      })),
    };
  }
  const tell = (mapId: string) => {
    const stored = d.store.get(mapId);
    if (stored?.meta.ux) d.tell(mapId, state(stored));
  };
  const change = (mapId: string, how: (s: { steps: FlowStep[]; edits: UxEdit[] }, stored: StoredMap) => Partial<{ steps: FlowStep[]; edits: UxEdit[] }>) => {
    const stored = need(mapId);
    d.store.save({ ...stored, ux: { ...saved(stored), ...how(saved(stored), stored) } });
    tell(mapId);
  };
  const setEdit = (mapId: string, id: string, what: Partial<UxEdit>) => change(mapId, (s) => ({ edits: s.edits.map((e) => (e.id === id ? { ...e, ...what } : e)) }));
  const setSteps = (mapId: string, steps: FlowStep[]) => {
    looks.delete(mapId);
    change(mapId, () => ({ steps }));
  };

  // ---------------------------------------------------------------- making a change
  const sessionOf = (s: StoredMap) => s.meta.explainerSession ?? s.meta.makerSession;
  const spend = (mapId: string, cost: number | null, session: string | null) => {
    const stored = d.store.get(mapId);
    if (stored) d.store.save({ ...stored, meta: { ...stored.meta, cost: stored.meta.cost + (cost ?? 0), explainerSession: session ?? stored.meta.explainerSession, updatedAt: new Date().toISOString() } });
  };

  /** Whether the page shows the running app rather than drawings. */
  const shown = (stored: StoredMap) => stored.map.nodes.some((n) => n.screen?.kind === 'capture');

  type Job = ReturnType<UxDeps['begin']>;
  type Made = { reply: string; session: string | null; drawings?: RawDrawings; versions: RawVersion[]; flow: boolean };
  /** Asks the agent, and makes what it changed where it can only write that down. Returns what it said, and drew. */
  async function make(mapId: string, prompt: string, label: string, session: string | null, job: Job, draw?: (raw: unknown) => string[]): Promise<Made> {
    const ask = async (text: string, resume: string | null) => {
      const r = await d.agent({ prompt: text, label, schema: d.edits ? DESIGN_REPORT_SCHEMA : DESIGN_FIX_SCHEMA, cwd: d.root, resume, model: d.model, edits: d.edits, draw, onProgress: job.onProgress, said: job.said, signal: job.signal });
      spend(mapId, r.cost, r.sessionId);
      return r;
    };
    const made = (raw: RawReply, s: string | null): Made => ({ reply: raw.concept, session: s, drawings: raw.drawings, versions: raw.versions ?? [], flow: !!raw.flow });
    let res = await ask(prompt, session);
    if (d.edits) {
      const raw = RawDesignReport.safeParse(res.output);
      return raw.success ? made(raw.data, res.sessionId) : { reply: 'Done.', session: res.sessionId, versions: [], flow: false };
    }
    for (let attempt = 0; ; attempt++) {
      const raw = RawDesignFix.safeParse(res.output);
      let problems: string[];
      if (raw.success) {
        if (!raw.data.edits.length && !raw.data.creates.length) return made(raw.data, res.sessionId);
        const fix = proposeFix(d.root, need(mapId).map, { summary: raw.data.concept.slice(0, 600), edits: raw.data.edits, creates: raw.data.creates });
        const done = fix.ok ? applyFix(d.root, fix.proposal) : fix;
        if (done.ok) return made(raw.data, res.sessionId);
        problems = done.problems;
      } else problems = raw.error.issues.slice(0, 6).map((i) => `${i.path.join('.')}: ${i.message}`);
      if (attempt) throw new Error(`The change couldn't be made: ${problems.join('; ')}`);
      res = await ask(['illuminate couldn\'t make that change:', ...problems.map((p) => `- ${p}`), '', 'Return it again, whole and corrected.'].join('\n'), res.sessionId);
    }
  }

  // ---------------------------------------------------------------- versions of a screen
  /** The newest version with this name, of that screen if there is one, and the turn it was drawn in. */
  const versionNamed = (mapId: string, name: string, screen: string | null): (UxVersion & { turn: string }) | undefined => {
    const all = saved(need(mapId)).edits.flatMap((e) => (e.versions ?? []).map((v) => ({ ...v, turn: e.id }))).reverse();
    return all.find((v) => v.name === name && v.screen === screen) ?? all.find((v) => v.name === name);
  };
  /** Puts versions the agent drew on the page. Returns what is wrong with those that can't be shown. */
  function drawVersions(mapId: string, id: string, raw: readonly RawVersion[]): string[] {
    const stored = need(mapId);
    const planned = new Map(saved(stored).steps.flatMap((s) => (s.kind === 'add' ? [[s.screen, s.drawing] as const] : [])));
    const problems: string[] = [];
    const drew: UxVersion[] = [];
    for (const r of raw) {
      const screen = r.screen ?? null;
      const wrong = (p: string) => problems.push(`"${r.name}": ${p}`);
      if (screen && !planned.has(screen) && !stored.map.nodes.some((n) => n.id === screen)) {
        wrong(`there is no screen \`${screen}\`; leave \`screen\` out for one the app doesn't have`);
        continue;
      }
      const start = r.from ? (drew.find((v) => v.name === r.from) ?? versionNamed(mapId, r.from, screen))?.sketch : screen ? planned.get(screen) : undefined;
      if (r.from && !start) {
        wrong(`there is no version called "${r.from}" to start from`);
        continue;
      }
      const got = d.drawings.version(mapId, r, start);
      if (Array.isArray(got)) got.forEach(wrong);
      else drew.push({ name: r.name, screen, sketch: got });
    }
    const again = (v: UxVersion) => drew.some((x) => x.name === v.name && x.screen === v.screen);
    if (drew.length) change(mapId, (s) => ({ edits: s.edits.map((e) => (e.id === id ? { ...e, versions: [...(e.versions ?? []).filter((v) => !again(v)), ...drew] } : e)) }));
    // More said about a planned screen, and one drawing of it back: that is how it is planned now.
    for (const screen of planned.keys()) {
      const mine = drew.filter((v) => v.screen === screen);
      if (mine.length === 1) change(mapId, (s) => ({ steps: s.steps.map((x) => (x.kind === 'add' && x.screen === screen ? { ...x, drawing: mine[0]!.sketch, drawn: undefined } : x)) }));
    }
    return problems;
  }
  /** What the code was just made to look like: the versions the agent says it built, or the only one it drew of a screen whose code it changed. */
  function builtAs(mapId: string, edit: UxEdit, raw: RawDrawings | undefined, written: readonly Written[], had: DrawingSet | null): Record<string, Sketch> {
    const out: Record<string, Sketch> = {};
    const mark = (v: UxVersion & { turn: string }) => {
      change(mapId, (s) => ({ edits: s.edits.map((e) => (e.id === v.turn ? { ...e, versions: e.versions?.map((x) => (x.name === v.name && x.screen === v.screen ? { ...x, built: edit.id } : x)) } : e)) }));
    };
    for (const s of raw?.screens ?? []) {
      const v = s.from ? versionNamed(mapId, s.from, s.screen) : undefined;
      if (!v) continue;
      out[s.screen] = v.sketch;
      mark(v);
    }
    const files = new Set(written.map((w) => w.file));
    const drew = saved(need(mapId)).edits.find((e) => e.id === edit.id)?.versions ?? [];
    for (const v of drew) {
      const screen = v.screen;
      if (!screen || out[screen] || drew.filter((x) => x.screen === screen).length > 1 || !had?.screens[screen]?.files.some((f) => files.has(f))) continue;
      // What it says about that screen itself goes before the drawing it showed on the way.
      if (!raw?.screens.some((s) => s.screen === screen)) out[screen] = v.sketch;
      mark({ ...v, turn: edit.id });
    }
    return out;
  }

  const unconfirmed = (map: CodeMap): Set<string> => {
    const r = check(map, d.root);
    return new Set([...Object.entries(r.nodes), ...Object.entries(r.edges), ...Object.entries(r.absences)].filter(([, c]) => c.status === 'unconfirmed').map(([id]) => id));
  };

  /** Brings the flow up to the code after a change. `built`: the plan that was built. Whether the flow now shows it. */
  async function follow(mapId: string, then: Stood | null, written: readonly Written[], built: readonly FlowStep[], moved: boolean, on: PointedAt | null, session: string | null, job: Job): Promise<boolean> {
    const start = need(mapId);
    let map = start.map;
    let off = unconfirmed(map);
    if (off.size && then) {
      const repo = createRepoReader(d.root);
      const moved = parseMap(reanchor(map, off, (f) => { const b = heldThen(d.root, then, f); return b ? b.toString('utf8') : null; }, (f) => repo.text(f)));
      const left = moved.ok ? unconfirmed(moved.map) : off;
      if (moved.ok && left.size < off.size) {
        map = moved.map;
        off = left;
      }
    }
    const put = (next: CodeMap) => {
      const latest = need(mapId);
      // A box drawn again comes without its picture: it keeps the one it has, and live.ts takes it again if it changed.
      const has = new Map(latest.map.nodes.map((n) => [n.id, n.screen]));
      const drawn = { ...next, nodes: next.nodes.map((n) => { const { screen: _, ...rest } = n; const kept = has.get(n.id); return kept ? { ...rest, screen: kept } : rest; }) };
      const now = { ...latest, map: drawn };
      d.store.save(now);
      d.publish(now);
      tell(mapId);
    };
    if (map !== start.map) put(map);
    // The flow quotes what was clicked ("taps Finish booking"), which may say something else now.
    const quoted = on && on.text.length > 2 ? [...map.nodes.map((n) => [n.id, n.name]), ...map.edges.map((e) => [e.id, e.label])].filter(([, words]) => words!.toLowerCase().includes(on.text.toLowerCase())).map(([id]) => id!) : [];
    if (!off.size && !built.length && !moved && !quoted.length) return true;

    job.status('Bringing the flow up to date');
    const flow = flowOf(start.map);
    let prompt = redrawPrompt({ map, report: check(map, d.root), written: written.map((w) => w.file), steps: built, flow, quoted, moved });
    let best: { map: CodeMap; off: number } | null = null;
    let resume = session;
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await d.agent({ prompt, label: 'Bringing the flow of screens up to the code', schema: MAP_PATCH_SCHEMA, cwd: d.root, resume, model: d.model, onProgress: job.onProgress, signal: job.signal });
      spend(mapId, res.cost, res.sessionId);
      resume = res.sessionId;
      const patched = applyPatch(map, res.output);
      const problems = patched.ok ? [] : [...patched.problems];
      if (patched.ok) {
        const planned = [...patched.map.nodes, ...patched.map.edges].filter((x) => x.proposed || x.removed).map((x) => x.id);
        if (planned.length) problems.push(`${planned.join(', ')}: the flow shows only what is in the code now, so no \`proposed\` or \`removed\``);
        else {
          const left = unconfirmed(patched.map);
          if (!best || left.size < best.off) best = { map: patched.map, off: left.size };
          if (!left.size) break;
          const r = check(patched.map, d.root);
          for (const [id, c] of [...Object.entries(r.nodes), ...Object.entries(r.edges)]) if (left.has(id)) problems.push(`${id}: ${c.reasons.join('; ')}`);
        }
      }
      prompt = patchRepairPrompt(problems);
    }
    if (!best || JSON.stringify(best.map) === JSON.stringify(map)) return !built.length;
    put(best.map);
    return true;
  }

  const aboutOf = (e: Pick<UxEdit, 'box' | 'name' | 'on' | 'showing'>): About => ({ ...(e.box ? { screen: e.name } : {}), ...(e.on ? { on: e.on } : {}), ...(e.showing ? { version: e.showing } : {}) });
  /** What the agent is asked for a message: what was said, about what, and the conversation it is part of. */
  function messagePrompt(mapId: string, edit: UxEdit, had: DrawingSet | null): string {
    const stored = need(mapId);
    const flow = flowOf(stored.map);
    const { flow: planned, steps } = withPlan(flow, saved(stored).steps);
    const node = stored.map.nodes.find((n) => n.id === edit.box);
    const got = node?.screen?.kind === 'capture' && node.screen.capture ? readCapture(d.root, node.screen.capture) : null;
    const nameOf = (id: string | null) => planned.screens.find((s) => s.id === id)?.name;
    const before = saved(stored).edits.slice(0, saved(stored).edits.findIndex((e) => e.id === edit.id)).filter((e) => e.status !== 'waiting' && e.status !== 'working');
    const earlier = before.slice(-6).map((e): Turn => ({
      ...aboutOf(e), said: [e.said, ...(e.also ?? []).map((a) => saidAbout(a.said, aboutOf(a)))].join(' / '), reply: e.reply ?? '', changed: !!e.files?.length, undone: e.status === 'undone',
      versions: (e.versions ?? []).map((v) => ({ name: v.name, ...(nameOf(v.screen) ? { screen: nameOf(v.screen)! } : {}) })),
    }));
    const drew = before.findLast((e) => e.versions?.length);
    const showing = edit.showing ? versionNamed(mapId, edit.showing, edit.box) : undefined;
    const inPlay = showing ? [showing] : drew && drew === before.at(-1) ? drew.versions!.filter((v) => !isBuilt(v, before)) : [];
    const step = steps.find((s) => s.kind === 'add' && s.screen === edit.box);
    const drawing = step?.kind === 'add' ? step.drawing : undefined;
    return chatPrompt({
      map: stored.map, flow, said: edit.said, about: aboutOf(edit), screen: edit.box ? { id: edit.box, name: edit.name } : null,
      address: got?.ok && got.capture.source.kind === 'app' ? got.capture.source.path : null,
      plan: planLines(flow, steps), earlier, edits: d.edits, set: had, drawn: !!had && !shown(stored), mapId,
      versions: [
        ...(drawing ? [{ name: `${edit.name}, as planned`, screen: edit.box!, sketch: drawing }] : []),
        ...inPlay.map((v) => ({ name: v.name, ...(v.screen ? { screen: v.screen } : {}), sketch: v.sketch })),
      ],
    });
  }

  async function run(mapId: string, edit: UxEdit) {
    working = mapId;
    const stored = need(mapId);
    const then = rememberTree(d.root);
    const steps = edit.kind === 'build' ? withPlan(flowOf(stored.map), saved(stored).steps).steps : [];
    const node = stored.map.nodes.find((n) => n.id === edit.box);
    const shot = node?.screen?.kind === 'capture' ? node.screen.capture : undefined;
    const had = d.drawings.keep(mapId);
    const now = d.drawings.state(mapId)?.screens ?? {};
    const fresh = Object.entries(now).filter(([, s]) => !s.stale).map(([id]) => id);
    const drawnBefore = node && !shot ? now[node.id]?.v : undefined;
    setEdit(mapId, edit.id, { status: 'working', ...(shot ? { before: shot } : {}), ...(drawnBefore ? { drawnBefore } : {}) });
    const label = edit.kind === 'build' ? 'Building the change to the flow' : edit.said;
    const job = d.begin(mapId, label, then);
    const began = Date.now();
    let error: string | undefined;
    let session = sessionOf(stored);
    let again: string[] = [];
    /** Keeps what Undo needs, and says which files were written. */
    const wrote = (): Written[] => {
      const written = then ? writtenSince(d.root, then) : [];
      if (written.length) memory.set(edit.id, { written, map: stored.map, steps: saved(stored).steps, drawings: had });
      return written;
    };
    try {
      const draw = (raw: unknown): string[] => {
        const read = RawVersions.safeParse(raw);
        return read.success ? drawVersions(mapId, edit.id, read.data) : read.error.issues.slice(0, 6).map((i) => `${i.path.join('.') || 'versions'}: ${i.message}`);
      };
      let prompt: string;
      if (edit.kind === 'build') {
        const flow = flowOf(stored.map);
        const look = looks.get(mapId);
        prompt = buildPrompt({ map: stored.map, flow, planned: withPlan(flow, steps).flow, steps, edits: d.edits, found: look?.state === 'done' ? [look.text, ...look.notes.map((n) => n.text)].join(' ') : null, drawn: !!had && !shown(stored) });
      } else prompt = messagePrompt(mapId, edit, had);
      const made = await make(mapId, prompt, label, session, job, had ? draw : undefined);
      session = made.session;
      let reply = made.reply;
      setEdit(mapId, edit.id, { reply });
      const wrong = made.versions.length && had ? drawVersions(mapId, edit.id, made.versions) : [];
      if (wrong.length) {
        const r = await d.agent({ prompt: versionsAgainPrompt(wrong), label, schema: DESIGN_REPORT_SCHEMA, cwd: d.root, resume: session, model: d.model, onProgress: job.onProgress, signal: job.signal });
        spend(mapId, r.cost, r.sessionId);
        session = r.sessionId ?? session;
        const raw = RawDesignReport.safeParse(r.output);
        const left = raw.success && raw.data.versions?.length ? drawVersions(mapId, edit.id, raw.data.versions) : wrong;
        if (left.length) reply += '\n\nNot everything drawn for this could be shown.';
      }
      const written = wrote();
      setEdit(mapId, edit.id, { files: written.map((w) => w.file) });
      const planned = Object.fromEntries(steps.flatMap((s) => (s.kind === 'add' && s.drawing ? [[s.screen, s.drawing]] : [])));
      if (written.length) {
        const followed = await follow(mapId, then, written, steps, made.flow, edit.on ?? null, session, job).catch((err: unknown) => {
          if (job.signal.aborted || err instanceof AgentStopped) throw err;
          return false;
        });
        wrote();
        again = d.drawings.settle(mapId, { fresh, raw: made.drawings, built: { ...planned, ...builtAs(mapId, edit, made.drawings, written, had) } });
        if (steps.length && followed) setSteps(mapId, []);
        else if (!followed) reply += '\n\nThe flow here couldn\'t be brought up to date with it.';
      }
      // Outside git nothing says what was written; what it says looks different is then all there is to go by.
      else if (!then && made.drawings) d.drawings.settle(mapId, { fresh, raw: made.drawings, built: builtAs(mapId, edit, made.drawings, [], had) });
      setEdit(mapId, edit.id, { status: 'done', reply, ms: Date.now() - began });
    } catch (err) {
      const written = wrote();
      error = d.errorText(err, job.signal);
      setEdit(mapId, edit.id, { status: 'failed', reply: `${error}${written.length ? ' What was already changed is still in your code; Undo takes it back.' : ''}`, files: written.map((w) => w.file), ms: Date.now() - began });
    }
    // What they said too late for this turn (or to an agent that can't be told in the middle of it) is said next.
    const also = saved(need(mapId)).edits.find((e) => e.id === edit.id)?.also ?? [];
    const late = also.slice(job.heard());
    if (late.length && !error) {
      setEdit(mapId, edit.id, { also: also.slice(0, also.length - late.length) });
      const turns = late.map((a): UxEdit => ({ id: newId('ed'), kind: 'message', ...a, at: Date.now(), status: 'waiting' }));
      for (const t of turns) mine.add(t.id);
      change(mapId, (s) => ({ edits: [...s.edits, ...turns].slice(-MOST_EDITS) }));
      queue.unshift(...turns.map((t) => ({ mapId, edit: t })));
    } else if (late.length) setEdit(mapId, edit.id, { also: also.map((a) => (late.includes(a) ? { ...a, unheard: true as const } : a)) });
    mine.delete(edit.id);
    working = null;
    const next = queue.some((q) => q.mapId === mapId || !d.taken(q.mapId));
    // New screens are pictured before the job is said to be done, so an agent waiting for what comes next gets that.
    const picturing = !error && !next && d.picture(mapId, session, again);
    d.end(mapId, label, { ...(error ? { error } : {}), more: next || picturing });
    tell(mapId);
    pump();
  }

  /** The next change waiting, on any page: they are made in the order they were asked for. */
  const queue: { mapId: string; edit: UxEdit }[] = [];
  function pump() {
    if (working) return;
    const next = queue.find((q) => !d.taken(q.mapId));
    if (!next) return;
    queue.splice(queue.indexOf(next), 1);
    void run(next.mapId, next.edit);
  }
  function ask(mapId: string, edit: UxEdit) {
    mine.add(edit.id);
    change(mapId, (s) => ({ edits: [...s.edits, edit].slice(-MOST_EDITS) }));
    queue.push({ mapId, edit });
    pump();
  }

  return {
    state,
    tell,
    pump,
    /** Changing code right now. */
    working: () => working !== null,
    /** Anything under way that the server shouldn't stop in the middle of. */
    busy: () => working !== null || queue.length > 0 || aside > 0,
    /** Captures something here still shows: the pictures from before, and those Undo brings back. */
    uses(capture: string): boolean {
      return [...memory.values()].some((m) => m.map.nodes.some((n) => n.screen?.capture === capture));
    },

    /** Something the person says: heard by the agent at its next step when it is at work here, else a turn of its own. */
    message(mapId: string, body: { box?: unknown; on?: unknown; showing?: unknown; said?: unknown }) {
      const stored = need(mapId);
      const said = short(body.said, 4000);
      if (!said) throw new UxError(400, 'Say something first.');
      const box = typeof body.box === 'string' && body.box ? body.box : null;
      const name = box ? withPlan(flowOf(stored.map), saved(stored).steps).flow.screens.find((s) => s.id === box)?.name : '';
      if (name === undefined) throw new UxError(404, 'That screen isn\'t in the flow any more.');
      const given = body.on && typeof body.on === 'object' ? (body.on as Record<string, unknown>) : null;
      const on = given && short(given.text, 200) ? { tag: short(given.tag, 20) || 'text', text: short(given.text, 200) } : null;
      const showing = short(body.showing, 40);
      const what = { said, box, name, ...(on ? { on } : {}), ...(showing ? { showing } : {}) };
      const at = working === mapId ? saved(stored).edits.find((e) => e.status === 'working' && mine.has(e.id)) : undefined;
      if (at && d.pass(mapId, saidAbout(said, aboutOf(what)))) return change(mapId, (s) => ({ edits: s.edits.map((e) => (e.id === at.id ? { ...e, also: [...(e.also ?? []), what] } : e)) }));
      ask(mapId, { id: newId('ed'), kind: 'message', ...what, at: Date.now(), status: 'waiting' });
    },

    /** Has a planned screen look like one of the versions drawn of it. Nothing is built, so nobody is asked. */
    take(mapId: string, id: string, name: string) {
      const v = saved(need(mapId)).edits.find((e) => e.id === id)?.versions?.find((x) => x.name === name);
      const step = saved(need(mapId)).steps.find((s) => s.kind === 'add' && s.screen === v?.screen);
      if (!v || !step) throw new UxError(404, 'That screen isn\'t planned any more.');
      change(mapId, (s) => ({ steps: s.steps.map((x) => (x.id === step.id ? { ...x, drawing: v.sketch, drawn: undefined } : x)) }));
    },

    /** Build the planned changes to the flow. */
    build(mapId: string) {
      const stored = need(mapId);
      const { steps } = withPlan(flowOf(stored.map), saved(stored).steps);
      if (!steps.length) throw new UxError(400, 'There is nothing planned to build.');
      if (saved(stored).edits.some((e) => e.kind === 'build' && mine.has(e.id))) throw new UxError(409, 'It is being built already.');
      ask(mapId, { id: newId('ed'), kind: 'build', box: null, name: 'The flow', said: planLines(flowOf(stored.map), steps).join('\n'), at: Date.now(), status: 'waiting' });
    },

    /** Forget a change that hasn't been started. */
    drop(mapId: string, id: string) {
      const i = queue.findIndex((q) => q.edit.id === id);
      if (i < 0) throw new UxError(409, 'It is being made already.');
      queue.splice(i, 1);
      mine.delete(id);
      change(mapId, (s) => ({ edits: s.edits.filter((e) => e.id !== id) }));
    },

    /** Puts the files a change wrote back as they were, and the flow with them. */
    undo(mapId: string, id: string) {
      const stored = need(mapId);
      const edit = saved(stored).edits.find((e) => e.id === id);
      const m = memory.get(id);
      if (!edit || !m) throw new UxError(404, 'This can\'t be undone here any more. Git still has the code from before.');
      if (working) throw new UxError(409, 'Something is being changed right now. Undo it once that is done.');
      if (!undoable(stored, edit)) throw new UxError(409, 'A later change touched the same files. Undo that one first.');
      const back = takeBack(d.root, m.written);
      if (!back.ok) throw new UxError(409, `It couldn't be undone: ${back.problems.join('; ')}.`);
      memory.delete(id);
      looks.delete(mapId);
      d.drawings.restore(mapId, m.drawings);
      // The screens keep the pictures they have (live.ts takes them again), and one that comes back gets its last one.
      const had = new Map(stored.map.nodes.map((n) => [n.id, n.screen]));
      const map: CodeMap = { ...m.map, nodes: m.map.nodes.map((n) => (had.get(n.id) ? { ...n, screen: had.get(n.id) } : n)) };
      const next: StoredMap = { ...stored, map, ux: { steps: edit.kind === 'build' ? m.steps : saved(stored).steps, edits: saved(stored).edits.map((e) => (e.id === id ? { ...e, status: 'undone' as const } : e)) } };
      d.store.save(next);
      d.publish(next);
      tell(mapId);
      // Built before its drawing was done, a planned screen comes back without one.
      for (const s of next.ux!.steps) if (s.kind === 'add' && !s.drawing && !drawing.has(s.id)) void draw(mapId, s.id);
    },

    /** Add a step to the plan for the flow. */
    step(mapId: string, body: Record<string, unknown>) {
      const stored = need(mapId);
      const flow = flowOf(stored.map);
      const at = (v: unknown) => (typeof v === 'string' && v ? v : null);
      const place = { after: at(body.after), before: at(body.before) };
      let step: FlowStep;
      if (body.kind === 'add') {
        const name = short(body.name, 60);
        if (!name) throw new UxError(400, 'Give the new screen a name.');
        step = { id: newId('st'), kind: 'add', screen: newId('screen'), name, about: short(body.about, 1000), ...place };
      } else if (body.kind === 'move') step = { id: newId('st'), kind: 'move', screen: String(body.screen ?? ''), ...place };
      else if (body.kind === 'remove') step = { id: newId('st'), kind: 'remove', screen: String(body.screen ?? '') };
      else throw new UxError(400, 'Say what to change in the flow.');
      const r = addStep(flow, saved(stored).steps, step);
      if ('problem' in r) throw new UxError(409, r.problem);
      setSteps(mapId, r.steps);
      if (step.kind === 'add') void draw(mapId, step.id);
    },
    /** Say something else about a planned screen; it is drawn again. */
    describe(mapId: string, id: string, body: { name?: unknown; about?: unknown }) {
      const step = saved(need(mapId)).steps.find((s) => s.id === id);
      if (step?.kind !== 'add') throw new UxError(404, 'That screen isn\'t planned any more.');
      setSteps(mapId, saved(need(mapId)).steps.map((s) => (s.id === id && s.kind === 'add' ? { ...s, name: short(body.name, 60) || s.name, about: short(body.about, 1000), drawing: undefined } : s)));
      void draw(mapId, id, step.drawing);
    },
    /** Take a step out of the plan (and what only made sense with it), or all of it. */
    unstep(mapId: string, id: string | null) {
      const stored = need(mapId);
      setSteps(mapId, id === null ? [] : withPlan(flowOf(stored.map), saved(stored).steps.filter((s) => s.id !== id)).steps);
    },

    /** Ask what the plan would break. Nothing is changed. */
    look(mapId: string) {
      const stored = need(mapId);
      const flow = flowOf(stored.map);
      const { flow: planned, steps } = withPlan(flow, saved(stored).steps);
      if (!steps.length) throw new UxError(400, 'There is nothing planned to look at.');
      if (looks.get(mapId)?.state === 'working') return;
      const mark: FlowLook = { state: 'working', text: '', notes: [] };
      looks.set(mapId, mark);
      tell(mapId);
      aside++;
      void d.agent({ prompt: lookPrompt(stored.map, flow, planned, steps), label: 'What the planned change to the flow would break', schema: LOOK_SCHEMA, cwd: d.root, resume: sessionOf(stored), model: d.model })
        .then((r) => {
          spend(mapId, r.cost, null);
          const raw = RawLook.parse(r.output);
          const known = new Set(planned.screens.map((s) => s.id));
          return { state: 'done' as const, text: raw.summary, notes: raw.notes.map((n) => ({ ...n, screen: known.has(n.screen) ? n.screen : '' })) };
        })
        .catch((err: unknown) => ({ state: 'failed' as const, text: err instanceof Error ? err.message : String(err), notes: [] }))
        .then((found) => {
          aside--;
          // The plan changed meanwhile: this is about another one.
          if (looks.get(mapId) === mark) looks.set(mapId, found);
          tell(mapId);
        });
    },
  };

  /** Draws a planned screen as it would look in the app, from what was said about it and the screens beside it. */
  async function draw(mapId: string, id: string, now?: Sketch) {
    const mark = {};
    const set = (what: { drawing?: Sketch; drawn?: 'working' | 'failed' }) => {
      if (drawing.get(id) === mark && d.store.get(mapId)?.ux?.steps.some((s) => s.id === id)) change(mapId, (s) => ({ steps: s.steps.map((x) => (x.id === id && x.kind === 'add' ? { ...x, drawn: undefined, ...what } : x)) }));
    };
    const stored = need(mapId);
    const step = saved(stored).steps.find((s) => s.id === id);
    if (step?.kind !== 'add') return;
    drawing.set(id, mark);
    set({ drawn: 'working' });
    aside++;
    try {
      const beside = [step.after, step.before].flatMap((b) => {
        const n = stored.map.nodes.find((x) => x.id === b);
        return n ? [{ id: n.id, name: n.name }] : [];
      });
      const look = d.drawings.keep(mapId);
      const r = await d.agent({ prompt: drawPlannedPrompt({ id: step.screen, name: step.name, about: step.about, set: look, beside, now }), label: `Drawing "${step.name}"`, schema: DRAWINGS_SCHEMA, cwd: d.root, resume: null, model: d.model, ...(look ? { tools: [] } : {}) });
      spend(mapId, r.cost, null);
      const sketch = d.drawings.planned(mapId, step.screen, RawDrawings.parse(r.output));
      set(sketch ? { drawing: sketch } : { drawn: 'failed' });
    } catch {
      set({ drawn: 'failed' });
    } finally {
      aside--;
      if (drawing.get(id) === mark) drawing.delete(id);
    }
  }
}
export type Ux = ReturnType<typeof createUx>;
