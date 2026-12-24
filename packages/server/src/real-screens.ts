// The app's own screens on a map's boxes. Claude writes sample data and how to reach each screen (app-plan.ts);
// illuminate runs a private copy of the app with it (app-run.ts) and pictures each screen (app-shots.ts). Claude never
// draws a screen here, and a picture that isn't of the right screen isn't used. One round to fix what didn't work;
// what still has no picture gets a wireframe instead (`sketchScreens`), as maps had before.
import { check, parseMap, type CodeMap, type MapNode } from '@illuminate/core';
import { listRepoFiles, DEFAULT_IGNORE } from '@illuminate/facts';
import type { Agent, Progress } from './agent';
import { AppPlan } from './app-plan';
import { appFiles, copyApp, findWebApp, lastLines, startApp, type AppFiles, type RunningApp, type WebApp } from './app-run';
import { createShots, type ScreenResult, type Shots } from './app-shots';
import { findChrome } from './chrome';
import type { Status } from './maker';
import { SCREEN_RULES } from './prompts';
import { APP_PLAN_SCHEMA, RawSketches, SKETCHES_SCHEMA } from './schemas';
import { saveCapture, type Shot } from './screens';

/** A journey's boxes that stand for a screen of the app as it is today and have no picture yet, or (`replace`) only a drawing. */
export function screenBoxes(map: CodeMap, replace = false): MapNode[] {
  if (map.view !== 'journey') return [];
  return map.nodes.filter((n) => n.kind === 'screen' && !n.proposed && !n.removed && (!n.screen || (replace && (n.screen.kind === 'wireframe' || n.screen.kind === 'sketch'))) && n.evidence.length);
}

/** Whether this repo has a web app illuminate can run here, before any map says which files matter. */
export function canPicture(root: string): boolean {
  if (!findChrome()) return false;
  return listRepoFiles(root, [...DEFAULT_IGNORE]).filter((f) => /(^|\/)package\.json$/.test(f)).some((f) => findWebApp(root, [f]).ok);
}

/** The app a map's screens belong to, if illuminate can run it. */
export const appOf = (root: string, map: CodeMap): ReturnType<typeof findWebApp> => {
  if (!findChrome()) return { ok: false, reason: 'there is no Chrome, Chromium, Edge or Brave on this machine' };
  return findWebApp(root, map.nodes.filter((n) => n.kind === 'screen').flatMap((n) => n.evidence.map((e) => e.file)));
};

const boxLines = (boxes: readonly MapNode[]) =>
  boxes.map((n) => `- \`${n.id}\` "${n.name}"${n.branch ? ` (only when: ${n.branch})` : ''}${n.explain?.concept ? `: ${n.explain.concept}` : ''} [${n.evidence.map((e) => `${e.file}:${e.line}`).join(', ')}]`);

const FRAMEWORK = { next: 'Next.js', vite: 'Vite' } as const;

/** `base`: the sample data other screens of this map already have, so new ones show the same people and things. */
export function planPrompt(map: CodeMap, boxes: readonly MapNode[], app: WebApp, base?: AppPlan | null): string {
  return [
    `illuminate will now picture the app's own screens for the map you made ("${map.question}"). It runs a private copy of the app (${FRAMEWORK[app.kind]}, in ${app.dir || 'the repo\'s own folder'}) with no network, no database and no settings or keys, opens each screen in a browser, and takes its picture. You write the sample data the app gets in place of its servers, and how to reach each screen. You don't draw anything, and you can't edit or run anything.`,
    '',
    '## The boxes to picture',
    ...boxLines(boxes),
    '',
    '## What to return',
    '- `screens`: one for each box above that is a screen of this app. Leave out a box that isn\'t (an email, another company\'s page).',
    '  - `go`: the address to open, from the first slash, with real-looking values in place of its parameters ("/orders/1042"). `lands`: where it ends up, only when the app itself sends the person on to another address.',
    '  - `steps`, only when the screen is reached by doing something on the page: `{ "do": "click", "on": "<the words on it>" }`, `{ "do": "fill", "on": "<its label or placeholder>", "value": "…" }`, `{ "do": "choose", "on": "<the select\'s label>", "value": "<the option>" }`, `{ "do": "upload", "on": "<words by the file field>", "value": "invoice.pdf" }` (a sample file), `{ "do": "wait", "on": "<words that appear when something slow is done>" }` (up to 20 seconds). Prefer opening the address directly when that shows the same thing.',
    '  - `shows`: 1 to 3 short texts that are on this screen and wouldn\'t be if it failed or were another screen: a heading, or a value from your sample data. A program looks for them word for word, so copy them from the code or your data exactly, each from one element.',
    '  - `highlight`: the words on the one thing the box is about (a button, a heading), copied from the code the box cites. Leave it out when there isn\'t one.',
    '  - `replies`: only what is different for this screen (an empty list, an error). `cookies`, `storage` (localStorage and sessionStorage both get it; `value` is always text, so JSON goes in as text): what the browser would hold by then, when the app looks there (someone signed in, what they picked on earlier screens). Each screen starts with none, so give them on every screen that needs them.',
    '- `replies`: the sample answer for every request those screens make, shared by all of them.',
    '  - `call`: the method, then the path exactly as that code asks for it, without the host: `"GET /api/orders"`. Requests made by the app\'s server (server components, route handlers, middleware) are answered too, by the path they ask for. If the browser asks a route of this app that calls another server, answer the browser\'s request. `*` stands for one part of a path. Add a query only when the answer depends on it.',
    '  - One address that answers many questions (GraphQL, RPC): one reply each, with `when`, text found in that request\'s body (the operation or method name). For JSON-RPC give only the result.',
    '  - `json` is the body, in exactly the shape the code reads: follow its types, and fill every field it uses, or the page breaks. `text` for a reply that isn\'t JSON; `status` when it isn\'t 200.',
    '- `env`: made-up values, only for settings the code fails without (a client made from an address and a key). Look at how the code uses them, never at a `.env` file, and never use a real value.',
    '',
    '## The data',
    '- Make it look like a normal day in this app: believable names, amounts and dates, 2 to 4 items in a list, the same people and things from one screen to the next, so the pictures follow on from each other. Invent everything; copy no real person\'s details from the repo.',
    '- Keep it short: what these screens show, not everything the types allow.',
    '- Data read straight from a database by the app\'s server can\'t be sampled. Leave out a screen that can\'t be drawn without it.',
    '',
    ...(base?.screens.length ? [
      '## What you gave for this map\'s other screens',
      'These screens are pictured already. Return only the new ones, with only the replies that are new or have to change (one for the same `call` and `when` replaces the one here); the rest stays as it is. Use the same people and things.',
      JSON.stringify(base).slice(0, 14_000),
      '',
    ] : []),
    'You have just read this code for the map. Read what is missing (how pages ask for data, the types of the replies, how signing in is checked, the routes), then answer. This is quick work: the person is looking at the map, waiting for the pictures.',
  ].join('\n');
}

/** `changed`: these screens worked until the app's code changed, just now. */
export function planRepairPrompt(results: readonly ScreenResult[], log: string, changed = false): string {
  return [
    changed
      ? 'The app\'s code just changed, and illuminate can\'t reach these screens any more the way you said (a button may have new words, a page a new address, a request a new reply):'
      : 'illuminate ran the app with your sample data. These screens aren\'t right yet:',
    ...results.map((r) => [
      `- \`${r.box}\`: ${r.problems.length ? r.problems.join('; ') : 'shown, but some of its data is missing'}.`,
      r.at ? `  It was at ${r.at}${r.text ? `, showing: "${r.text.slice(0, 350)}"` : ''}` : '',
      r.missing.length ? `  Asked for with no reply from you: ${r.missing.slice(0, 12).join(', ')}` : '',
    ].filter(Boolean).join('\n')),
    ...(log ? ['', `The end of what the app's server printed: ${log}`] : []),
    '',
    'Return the same form with only what changes: in `screens`, each of these screens, complete, with the fix (leave out one that can\'t work); in `replies`, the replies to add or correct (one for the same `call` and `when` replaces yours); `env` only if a setting is missing. Everything else stays as you gave it.',
  ].join('\n');
}

export function sketchPrompt(boxes: readonly MapNode[], why: Record<string, string>): string {
  return [
    'These boxes on the map have no picture of the app\'s own screen, so give them a wireframe instead, drawn from the code:',
    ...boxLines(boxes).map((l, i) => `${l}${why[boxes[i]!.id] ? ` (no picture: ${why[boxes[i]!.id]!.slice(0, 160)})` : ''}`),
    '',
    'Return `pages` and `screens` (`{ "node": "<box id>", "screen": { "kind": "wireframe", … } }`). Leave out a box whose page can\'t be drawn usefully: no picture is better than a thin one.',
    '',
    ...SCREEN_RULES,
  ].join('\n');
}

/** A plan with the corrections of a second one: a reply for the same request replaces the first. */
export function mergePlans(a: AppPlan, b: AppPlan): AppPlan {
  const key = (r: AppPlan['replies'][number]) => `${r.call}\0${r.when ?? ''}`;
  const over = new Set(b.replies.map(key));
  const env = new Map([...(a.env ?? []), ...(b.env ?? [])].map((e) => [e.name, e]));
  return { env: [...env.values()], replies: [...b.replies, ...a.replies.filter((r) => !over.has(key(r)))], screens: [...a.screens.filter((s) => !b.screens.some((x) => x.box === s.box)), ...b.screens] };
}

/** The map with a screen put on a box, if the checker accepts it there. */
function withScreen(map: CodeMap, root: string, box: string, screen: MapNode['screen'], pages?: CodeMap['pages']): CodeMap | null {
  const next = parseMap({ ...map, ...(pages ? { pages } : {}), nodes: map.nodes.map((n) => (n.id === box ? { ...n, screen } : n)) });
  return next.ok && check(next.map, root).screens[box]?.status === 'confirmed' ? next.map : null;
}

/**
 * Puts a screenshot on a box. The mark is left out when it can't be checked (its words aren't in the code the box
 * cites, or aren't on the screen): the picture is right without it.
 */
export function showCapture(map: CodeMap, root: string, box: string, capture: string, highlight?: string): CodeMap | null {
  return (highlight ? withScreen(map, root, box, { kind: 'capture', capture, highlight }) : null) ?? withScreen(map, root, box, { kind: 'capture', capture });
}

/** An app on show: its private copy, its server once it runs, and the browser its screens are pictured in. */
export type Stage = {
  app: WebApp;
  /** The copy. */
  at: string;
  /** The project's files as they were when they were last brought into the copy. */
  files: AppFiles;
  shots: Shots;
  running: RunningApp | null;
  /** Starts the app's server, with these settings; one that was running is stopped. */
  start(env: AppPlan['env']): Promise<void>;
  close(): void;
};
export type AppTools = { can?: typeof canPicture; find?: typeof appOf; copy?: typeof copyApp; start?: typeof startApp; shots?: typeof createShots };

/** Makes the private copy (or brings it up to date) and opens the browser. The app's server isn't started yet. */
export async function openStage(root: string, app: WebApp, tools?: AppTools, signal?: AbortSignal): Promise<Stage> {
  const files = await appFiles(root, app);
  const at = await (tools?.copy ?? copyApp)(root, app);
  const shots = (tools?.shots ?? createShots)({ app, at });
  void shots.ready().catch(() => {});
  let closed = false;
  const stage: Stage = {
    app, at, files, shots, running: null,
    async start(env) {
      stage.running?.stop();
      stage.running = null;
      const running = await (tools?.start ?? startApp)({ app, at, env, answer: shots.answer, signal });
      if (closed) running.stop();
      else stage.running = running;
    },
    close() {
      closed = true;
      stage.running?.stop();
      stage.running = null;
      shots.close();
    },
  };
  return stage;
}

/** Asks for a plan until it can be read (one correction), keeping only the screens asked for. */
export async function askPlan(o: Pick<RealScreensOptions, 'agent' | 'root' | 'model' | 'agentName' | 'onProgress' | 'signal'> & { prompt: string; session: string | null; boxes: ReadonlySet<string> }): Promise<{ plan: AppPlan; session: string | null; cost: number }> {
  let { session, prompt } = o;
  let cost = 0;
  for (let attempt = 0; ; attempt++) {
    const res = await o.agent({ prompt, label: 'Sample data for the app\'s real screens', schema: APP_PLAN_SCHEMA, cwd: o.root, resume: session, model: o.model, onProgress: o.onProgress, signal: o.signal });
    session = res.sessionId;
    cost += res.cost ?? 0;
    const parsed = AppPlan.safeParse(res.output);
    if (parsed.success) return { plan: { ...parsed.data, screens: parsed.data.screens.filter((s) => o.boxes.has(s.box)) }, session, cost };
    const wrong = parsed.error.issues.slice(0, 8).map((i) => `${i.path.join('.') || '(reply)'}: ${i.message}`);
    if (attempt) throw new Error(`${o.agentName ?? 'Claude'}'s sample data couldn't be read: ${wrong.join('; ')}`);
    prompt = ['Your reply couldn\'t be read:', ...wrong.map((w) => `- ${w}`), '', 'Return it again, complete and corrected.'].join('\n');
  }
}

export type RealScreensOptions = {
  root: string;
  map: CodeMap;
  agent: Agent;
  session: string | null;
  model?: string;
  agentName?: string;
  onProgress?: (p: Progress | Status) => void;
  /** A screen's picture, saved: called as each one is taken. */
  onShot: (box: string, capture: string, highlight?: string) => void;
  signal?: AbortSignal;
  /** Take the place of the wireframes a map has. */
  replace?: boolean;
  /** Stand-ins for finding and running the app, and the browser (tests). */
  tools?: AppTools;
  /** The plan for screens pictured before, which this adds to. */
  base?: AppPlan | null;
  /** Lends the app already running for this map, one use at a time (live.ts); null when none is. It is left running. */
  hold?: <T>(work: (stage: Stage | null) => Promise<T>) => Promise<T>;
  /** Takes over the running app and the plan instead of the app being stopped at the end. */
  keep?: (stage: Stage, plan: AppPlan) => void;
  /** Picture each page all the way down, with everything on it that can be pointed at. */
  whole?: boolean;
};
export type RealScreensResult = {
  shown: string[];
  /** Why a box got no picture, by box (one Claude left out says so). */
  failed: Record<string, string>;
  session: string | null;
  cost: number;
};

export async function realScreens(o: RealScreensOptions): Promise<RealScreensResult> {
  const say = (text: string) => o.onProgress?.({ kind: 'status', text });
  const who = o.agentName ?? 'Claude';
  const boxes = screenBoxes(o.map, o.replace);
  const found = (o.tools?.find ?? appOf)(o.root, o.map);
  if (!found.ok) throw new Error(`The app can't be run here: ${found.reason}.`);
  const { app } = found;
  let session = o.session;
  let cost = 0;
  const wanted = new Set(boxes.map((b) => b.id));
  // Claude is asked right away, before anything is awaited, so an agent waiting for its next piece of work gets this
  // one. The copy is made meanwhile.
  const ask = async (prompt: string): Promise<AppPlan> => {
    const r = await askPlan({ ...o, prompt, session, boxes: wanted });
    session = r.session;
    cost += r.cost;
    return r.plan;
  };
  say(`${who} is writing sample data for the app's screens`);
  const hold = o.hold ?? (<T>(work: (stage: Stage | null) => Promise<T>) => work(null));
  let lent = false;
  const opening = hold(async (st) => {
    lent = !!st;
    return st ?? openStage(o.root, app, o.tools, o.signal);
  });
  opening.catch(() => {}); // reported where it is awaited
  // While Claude writes, the app starts and builds its front page, and the browser opens: that is most of the wait for
  // the first picture. An app that can't start without settings starts once Claude has given them.
  const warming = opening.then(async (st) => {
    if (st.running) return;
    await st.start(o.base?.env ?? []);
    void fetch(st.running!.origin, { signal: AbortSignal.timeout(60_000) }).then((r) => r.text()).catch(() => {});
  });
  warming.catch(() => {}); // started again, and reported, below
  const results = new Map<string, ScreenResult>();
  const saved = new Set<string>();
  let handed = false;
  try {
    const first = await ask(planPrompt(o.map, boxes, app, o.base));
    let plan = o.base ? mergePlans(o.base, first) : first;
    const stage = await opening;
    await warming.catch(() => {});
    const restart = () => hold((st) => (st ?? stage).start(plan.env));
    const save = (r: ScreenResult, shot: Shot, highlight?: string) => {
      saved.add(r.box);
      o.onShot(r.box, saveCapture(o.root, shot, { kind: 'app', path: r.at, dir: app.dir }).id, highlight);
    };
    const take = async (screens: AppPlan['screens']) => {
      for (const [i, s] of screens.entries()) {
        if (o.signal?.aborted) throw new Error('Stopped.');
        say(`Opening the app's screens: ${i + 1} of ${screens.length}`);
        const r = await hold(async (st) => {
          const on = st ?? stage;
          if (!on.running) throw new Error('The app stopped while its screens were being pictured.');
          return on.shots.take(on.running, s, plan.replies, o.whole);
        });
        const before = results.get(s.box);
        // A second try that went wrong doesn't take away a picture that was right.
        if (before?.shot && !r.shot) continue;
        results.set(s.box, { ...r, nearly: r.nearly ?? before?.nearly ?? null });
        if (r.shot) save(r, r.shot, s.highlight);
      }
    };
    if (first.screens.length) {
      let broken = '';
      if (!stage.running || first.env?.length) {
        say('Starting a private copy of the app');
        try {
          await restart();
        } catch (err) {
          if (o.signal?.aborted) throw err;
          broken = err instanceof Error ? err.message : String(err);
          for (const s of first.screens) results.set(s.box, { box: s.box, shot: null, nearly: null, problems: [broken], missing: [], at: '', text: '' });
        }
      }
      if (!broken) await take(first.screens);
      // A right picture is asked about again only when the app's own servers were asked something Claude missed, not
      // for what another company's script wanted (a map's tiles).
      const redo = [...results.values()].filter((r) => !r.shot || r.missing.some((m) => / \//.test(m)));
      if (redo.length) {
        say(`Asking ${who} to fix the sample data for ${redo.length === 1 ? 'a screen' : `${redo.length} screens`}`);
        const log = !broken && redo.some((r) => r.problems.some((p) => /server answered|shows an error/.test(p))) ? lastLines(stage.running?.log() ?? '') : '';
        const fix = await ask(planRepairPrompt(redo, log));
        plan = mergePlans(plan, fix);
        if (fix.screens.length) {
          if (broken || fix.env?.length) await restart();
          await take(fix.screens);
        }
      }
      // The right screen with some of its data missing beats a drawing of it.
      for (const s of plan.screens) {
        const r = results.get(s.box);
        if (r?.nearly && !saved.has(s.box)) save(r, r.nearly, s.highlight);
      }
    }
    // Only screens that could be reached are worth going back to.
    const reached = { ...plan, screens: plan.screens.filter((s) => saved.has(s.box) || o.base?.screens.some((b) => b.box === s.box)) };
    if (o.keep && !o.signal?.aborted && reached.screens.length) await hold(async (st) => {
      const on = st ?? stage;
      if (!on.running) return;
      handed = true;
      o.keep!(on, reached);
    });
  } finally {
    await warming.catch(() => {});
    if (!handed && !lent) void opening.then((st) => st.close(), () => {});
  }
  const shown = boxes.filter((b) => saved.has(b.id)).map((b) => b.id);
  const failed = Object.fromEntries(boxes.filter((b) => !shown.includes(b.id)).map((b) => [b.id, results.get(b.id)?.problems[0] ?? '']));
  return { shown, failed, session, cost };
}

/** Wireframes for the boxes still without a picture; the map with those the checker confirmed. */
export async function sketchScreens(o: Pick<RealScreensOptions, 'root' | 'agent' | 'session' | 'model' | 'agentName' | 'onProgress' | 'signal'> & {
  /** The map as it is when the sketches arrive (it may have been drawn on meanwhile). */
  latest: () => CodeMap | null;
  map: CodeMap;
  why: Record<string, string>;
}): Promise<{ map: CodeMap | null; session: string | null; cost: number }> {
  const boxes = screenBoxes(o.map);
  if (!boxes.length) return { map: null, session: o.session, cost: 0 };
  o.onProgress?.({ kind: 'status', text: `${o.agentName ?? 'Claude'} is sketching ${boxes.length === 1 ? 'a screen' : `${boxes.length} screens`}` });
  const res = await o.agent({ prompt: sketchPrompt(boxes, o.why), label: 'Sketches of the app\'s screens', schema: SKETCHES_SCHEMA, cwd: o.root, resume: o.session, model: o.model, onProgress: o.onProgress, signal: o.signal });
  const raw = RawSketches.safeParse(res.output);
  const base = o.latest();
  let map = base;
  let drawn = 0;
  if (raw.success && map) {
    const open = new Set(screenBoxes(map).map((b) => b.id));
    for (const s of raw.data.screens) {
      if (!open.has(s.node) || s.screen.kind !== 'wireframe') continue;
      const page = raw.data.pages.find((p) => p.id === s.screen.page);
      if (!page) continue;
      const pages = [...(map.pages ?? []).filter((p) => p.id !== page.id), page];
      const next: CodeMap | null = withScreen(map, o.root, s.node, s.screen, pages);
      if (next) {
        map = next;
        drawn++;
      }
    }
  }
  return { map: drawn ? map : null, session: res.sessionId, cost: res.cost ?? 0 };
}
