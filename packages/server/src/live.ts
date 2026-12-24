// Keeping the pictures of an app's screens up to date by themselves, while a page made for design work (ux.ts) is open.
// The private copy of the app (app-run.ts) stays running with its sample data, and the project's files are looked over
// every second or so: what was written, by the agent, in an editor or by git, is brought into the copy, and each screen
// is opened again and pictured. No model is asked: the way to each screen and its sample data were written once, when
// the screens were first pictured, and are kept beside the map. Only when a screen can't be reached any more, because
// the change moved it or it asks for something new, is the agent asked to bring that up to date (`mend`).
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { readCapture, type Capture, type CodeMap } from '@illuminate/core';
import type { Agent } from './agent';
import { mayRun } from './app-consent';
import { AppPlan } from './app-plan';
import { appFiles, filesBetween, lastLines, syncFiles, type AppFiles } from './app-run';
import type { ScreenResult } from './app-shots';
import { appOf, askPlan, mergePlans, openStage, planRepairPrompt, showCapture, type AppTools, type Stage } from './real-screens';
import { saveCapture, type Shot } from './screens';
import type { StoredMap } from './store';

export type LiveState = {
  /** `off`: there is nothing to keep up to date yet. */
  state: 'off' | 'starting' | 'on' | 'failed';
  text?: string;
  /** The screens being pictured again, the next one first. */
  refreshing: string[];
  /** Screens that can't be shown as they are now, and why; each still has its last picture. */
  broken: Record<string, string>;
};

const planFile = (root: string, id: string) => path.join(root, '.illuminate', 'plans', `${id}.json`);
const signature = (files: AppFiles) => crypto.createHash('sha256').update(JSON.stringify([...files].sort())).digest('hex');
const squash = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** Whether a page whose marking words are gone is still the same screen: at least half of what it had is there. */
export function sameScreen(before: Pick<Capture, 'elements'>, now: Pick<Shot, 'elements'>): boolean {
  const had = new Set(before.elements.map((e) => squash(e.text)));
  if (!had.size) return false;
  const has = new Set(now.elements.map((e) => squash(e.text)));
  return [...had].filter((t) => has.has(t)).length >= had.size / 2;
}

/** The words that mark a screen, after a change took some of them away: those still there, else what it says now. */
export function newMarks(shows: readonly string[], now: Pick<Shot, 'elements' | 'text'>): string[] {
  const all = squash([now.text, ...now.elements.map((e) => e.text)].join(' '));
  const left = shows.filter((w) => all.includes(squash(w)));
  if (left.length) return left;
  const heading = now.elements.find((e) => /^h[1-4]$/.test(e.tag)) ?? now.elements[0];
  return heading ? [heading.text] : [...shows];
}

export function createLive(o: {
  root: string;
  agent: Agent;
  model?: string;
  agentName: () => string;
  store: { get(id: string): StoredMap | null; save(m: StoredMap): void };
  publish: (m: StoredMap) => void;
  /** Something about a map's live screens changed. */
  tell: (mapId: string) => void;
  /** Whether the code is being changed right now: a screen that breaks meanwhile may only be half done. */
  changing: () => boolean;
  /** A picture was replaced and may not be needed any more. */
  dropped: (capture: string) => void;
  tools?: AppTools;
  /** How often the files are looked over (default 800 ms). Tests use less. */
  every?: number;
  /** How long the app's server gets to notice what was written (default 400 ms). */
  notice?: number;
}) {
  const every = o.every ?? 800;
  const notice = o.notice ?? 400;
  type OnShow = {
    pages: number;
    focus: string | null;
    /** To picture again; `again` when a screen that should have changed came out the same (the server hadn't noticed). */
    todo: Set<string>;
    again: Set<string>;
    failed: Map<string, ScreenResult>;
    broken: Record<string, string>;
    state: LiveState['state'];
    text?: string;
    mending: boolean;
    /** The files as they were when it was last mended: once for each state of the code. */
    mendedAt: string;
  };
  const shown = new Map<string, OnShow>();
  const plans = new Map<string, AppPlan>();
  let stage: Stage | null = null;
  /** Everything that uses the running app goes one after the other. */
  let turn: Promise<unknown> = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const abort = new AbortController();

  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const next = turn.then(work, work);
    turn = next.catch(() => {});
    return next;
  };
  const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

  const planOf = (mapId: string): AppPlan | null => {
    const had = plans.get(mapId);
    if (had) return had;
    try {
      const saved = AppPlan.safeParse((JSON.parse(fs.readFileSync(planFile(o.root, mapId), 'utf8')) as { plan: unknown }).plan);
      if (saved.success) plans.set(mapId, saved.data);
      return saved.success ? saved.data : null;
    } catch {
      return null;
    }
  };
  /** Kept beside the map, with what the app's files were when all its pictures were right. */
  const savePlan = (mapId: string, plan: AppPlan, files: AppFiles | null) => {
    plans.set(mapId, plan);
    const file = planFile(o.root, mapId);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({ ...(files ? { files: signature(files) } : {}), plan }, null, 2)}\n`);
  };
  const picturedAt = (mapId: string): string | null => {
    try {
      return (JSON.parse(fs.readFileSync(planFile(o.root, mapId), 'utf8')) as { files?: string }).files ?? null;
    } catch {
      return null;
    }
  };

  /** The screens of a map that can be pictured again: on the map, and with a way to reach them. */
  const reachable = (map: CodeMap, plan: AppPlan) => plan.screens.filter((s) => map.nodes.some((n) => n.id === s.box && !n.proposed && !n.removed)).map((s) => s.box);
  /** All of them, the one being looked at first, then those whose own code was written. */
  function markAll(mapId: string, at: OnShow, written: readonly string[]) {
    const map = o.store.get(mapId)?.map;
    const plan = planOf(mapId);
    if (!map || !plan) return;
    const cites = (id: string) => map.nodes.find((n) => n.id === id)?.evidence.some((e) => written.includes(e.file)) ?? false;
    const rank = (id: string) => (id === at.focus ? 0 : cites(id) ? 1 : 2);
    at.todo = new Set(reachable(map, plan).sort((a, b) => rank(a) - rank(b)));
    at.again = new Set([...at.todo].filter((id) => rank(id) < 2));
    at.failed.clear();
  }

  const set = (mapId: string, at: OnShow, change: Partial<OnShow>) => {
    Object.assign(at, change);
    o.tell(mapId);
  };

  /** Puts a new picture on its box, unless the screen looks the way it did; whether it changed. */
  function put(mapId: string, at: OnShow, box: string, r: ScreenResult, shot: Shot, dir: string): boolean {
    const latest = o.store.get(mapId);
    const node = latest?.map.nodes.find((n) => n.id === box);
    if (!latest || !node) return false;
    const old = node.screen?.kind === 'capture' ? node.screen.capture ?? null : null;
    const had = old ? readCapture(o.root, old) : null;
    delete at.broken[box];
    if (had?.ok && had.capture.sha256 === crypto.createHash('sha256').update(shot.png).digest('hex')) return false;
    const capture = saveCapture(o.root, shot, { kind: 'app', path: r.at, dir });
    const map = showCapture(latest.map, o.root, box, capture.id);
    if (!map) return false;
    const next = { ...latest, map };
    o.store.save(next);
    o.publish(next);
    if (old) o.dropped(old);
    return true;
  }

  async function takeOne(mapId: string, at: OnShow, box: string) {
    const plan = planOf(mapId)!;
    const screen = plan.screens.find((s) => s.box === box);
    const st = stage!;
    if (!screen || !st.running) return void at.todo.delete(box);
    const r = await st.shots.take(st.running, screen, plan.replies, true);
    if (stopped) return;
    const node = o.store.get(mapId)?.map.nodes.find((n) => n.id === box);
    const before = node?.screen?.kind === 'capture' ? readCapture(o.root, node.screen.capture ?? '') : null;
    const same = r.reworded && before?.ok && sameScreen(before.capture, r.reworded) ? r.reworded : null;
    const shot = r.shot ?? same;
    at.todo.delete(box);
    if (!shot) {
      at.failed.set(box, r);
      return o.tell(mapId);
    }
    at.failed.delete(box);
    // The change took its marking words away: the words there now mark it from here on.
    if (!r.shot) savePlan(mapId, { ...plan, screens: plan.screens.map((s) => (s.box === box ? { ...s, shows: newMarks(s.shows, shot) } : s)) }, null);
    const changed = put(mapId, at, box, r, shot, st.app.dir);
    // It should have changed and didn't: the app's server may not have noticed the new code yet. Once more, last.
    if (!changed && at.again.delete(box)) at.todo.add(box);
    else at.again.delete(box);
    o.tell(mapId);
  }

  /** Brings in what was written since the last look. True when there was something. */
  async function catchUp(): Promise<boolean> {
    const st = stage!;
    const now = await appFiles(o.root, st.app);
    const written = filesBetween(st.files, now);
    if (!written.length) return false;
    st.files = now;
    await syncFiles(o.root, st.app, st.at, written);
    for (const [id, at] of shown) if (planOf(id)) {
      markAll(id, at, written);
      o.tell(id);
    }
    // New packages need the whole copy again.
    if (written.some((f) => /(^|\/)(package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/.test(f))) return close(), true;
    await wait(notice);
    return true;
  }
  function close() {
    stage?.close();
    stage = null;
  }

  /** One look: the app started if it isn't, new code brought in, and the screens it may have changed pictured. */
  async function look(mapId: string, at: OnShow) {
    const stored = o.store.get(mapId);
    const plan = planOf(mapId);
    if (!stored || !plan || mayRun(o.root) !== true) return;
    const found = (o.tools?.find ?? appOf)(o.root, stored.map);
    if (!found.ok) return;
    if (stage && (stage.app.dir !== found.app.dir || stage.app.copy !== found.app.copy)) close();
    if (!stage?.running) {
      // One that wouldn't start is tried again once its code changes.
      if (at.state === 'failed' && at.mendedAt === signature(await appFiles(o.root, found.app))) return;
      set(mapId, at, { state: 'starting', text: undefined });
      close();
      const st = await openStage(o.root, found.app, o.tools, abort.signal);
      if (stopped) return st.close();
      stage = st;
      try {
        await st.start(plan.env);
      } catch (err) {
        const text = err instanceof Error ? err.message : String(err);
        const files = signature(st.files);
        close();
        return set(mapId, at, { state: 'failed', text, mendedAt: files });
      }
    }
    // Started just now, or running already when this page was opened.
    if (at.state !== 'on') {
      if (picturedAt(mapId) !== signature(stage.files)) markAll(mapId, at, []);
      set(mapId, at, { state: 'on' });
    }
    for (;;) {
      await catchUp();
      if (stopped || !stage?.running || !shown.has(mapId)) return;
      const next = [...at.todo][0];
      if (!next) break;
      await takeOne(mapId, at, next);
    }
    // One a change took out of the flow has nothing left to show.
    const there = new Set(reachable(o.store.get(mapId)?.map ?? stored.map, planOf(mapId)!));
    for (const box of [...at.failed.keys(), ...Object.keys(at.broken)]) if (!there.has(box)) {
      at.failed.delete(box);
      delete at.broken[box];
      o.tell(mapId);
    }
    if (at.failed.size) return void (o.changing() || at.mending || settle(mapId, at));
    const files = signature(stage.files);
    if (picturedAt(mapId) !== files) savePlan(mapId, planOf(mapId)!, stage.files);
  }

  /** Screens that still can't be reached with the change done: asked about once, then said. */
  function settle(mapId: string, at: OnShow) {
    const results = [...at.failed.values()];
    const files = signature(stage!.files);
    const say = () => {
      for (const r of results) if (at.failed.has(r.box)) at.broken[r.box] = r.problems[0] ?? 'it couldn\'t be opened';
      at.failed.clear();
      o.tell(mapId);
    };
    if (at.mendedAt === files) return say();
    at.mendedAt = files;
    at.mending = true;
    const stored = o.store.get(mapId)!;
    const log = results.some((r) => r.problems.some((p) => /server answered|shows an error/.test(p))) ? lastLines(stage!.running?.log() ?? '') : '';
    void askPlan({ agent: o.agent, root: o.root, model: o.model, agentName: o.agentName(), signal: abort.signal, prompt: planRepairPrompt(results, log, true), session: stored.meta.explainerSession ?? stored.meta.makerSession, boxes: new Set(results.map((r) => r.box)) })
      .then(({ plan: fix, cost }) => {
        const latest = o.store.get(mapId);
        if (latest && cost) o.store.save({ ...latest, meta: { ...latest.meta, cost: latest.meta.cost + cost } });
        if (!fix.screens.length && !fix.replies.length) return say();
        savePlan(mapId, mergePlans(planOf(mapId)!, fix), null);
        for (const r of results) if (at.failed.delete(r.box)) at.todo.add(r.box);
      })
      .catch(say)
      .finally(() => {
        at.mending = false;
        o.tell(mapId);
      });
    o.tell(mapId);
  }

  const tick = async () => {
    timer = null;
    const began = Date.now();
    for (const [id, at] of [...shown]) {
      if (stopped) return;
      await inTurn(() => look(id, at)).catch((err: unknown) => set(id, at, { state: 'failed', text: err instanceof Error ? err.message : String(err) }));
    }
    // A big project takes longer to look over, so it is looked over less often.
    if (!stopped && shown.size) timer = setTimeout(() => void tick(), Math.max(every, Math.min(5000, (Date.now() - began) * 2)));
    else if (!shown.size) void inTurn(async () => close());
  };

  return {
    /** A page is open on this map: its screens are kept up to date until the last one leaves. */
    open(mapId: string) {
      const at = shown.get(mapId) ?? { pages: 0, focus: null, todo: new Set(), again: new Set(), failed: new Map(), broken: {}, state: 'off', mending: false, mendedAt: '' };
      at.pages++;
      shown.set(mapId, at);
      if (!timer && !stopped) timer = setTimeout(() => void tick(), 0);
    },
    leave(mapId: string) {
      const at = shown.get(mapId);
      if (at && --at.pages <= 0) shown.delete(mapId);
    },
    plan: planOf,
    /**
     * The running app for `work`, with nothing else using it meanwhile; null when it isn't running. What was written
     * since the last look is brought in first: a screen that was just built isn't in the copy yet.
     */
    hold: <T>(work: (stage: Stage | null) => Promise<T>): Promise<T> => inTurn(async () => {
      if (stage?.running) await catchUp();
      return work(stage?.running ? stage : null);
    }),
    /** The app that was just pictured stays on while a page is open, and its plan is kept. Called from `hold`. */
    keep(mapId: string, kept: Stage, plan: AppPlan) {
      if (stopped) return kept.close();
      if (!shown.size) {
        savePlan(mapId, plan, kept.files);
        return kept.close();
      }
      if (stage !== kept) close();
      stage = kept;
      const at = shown.get(mapId);
      // Screens still to be pictured again: not all of them are right for these files yet.
      savePlan(mapId, plan, at?.todo.size ? null : kept.files);
      if (at) set(mapId, at, { state: 'on', text: undefined });
    },
    /** The screen the person is looking at closely is pictured first. */
    focus(mapId: string, box: string | null) {
      const at = shown.get(mapId);
      if (at) at.focus = box;
    },
    of(mapId: string): LiveState {
      const at = shown.get(mapId);
      if (!at) return { state: 'off', refreshing: [], broken: {} };
      return { state: at.state, ...(at.text ? { text: at.text } : {}), refreshing: [...new Set([...at.todo, ...at.failed.keys()])], broken: { ...at.broken } };
    },
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      abort.abort();
      close();
    },
  };
}
export type Live = ReturnType<typeof createLive>;
