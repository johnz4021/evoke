// The app's real screens on a journey's boxes, as the server runs it: the map is shown first, then each picture goes on
// its box as it is taken (real-screens.ts), and boxes left without one get a wireframe. Asked once for each project
// (app-consent.ts), since it runs the project's code. On a design page (`meta.ux`) the screens are drawn from the code
// instead (drawings.ts), whatever the app is written in, and running it is only on offer. Questions can be asked meanwhile, so every picture goes on the
// map as it is saved at that moment, and a map changed by an answer keeps the pictures taken since (`keepScreens`).
import type { CodeMap } from '@illuminate/core';
import type { Agent } from './agent';
import { screensOf, type Drawings } from './drawings';
import { mayRun, rememberMayRun } from './app-consent';
import { appOf, canPicture, realScreens, screenBoxes, showCapture, sketchScreens, type RealScreensOptions } from './real-screens';
import type { Live } from './live';
import type { StoredMap } from './store';

export type Pictures =
  /** The boxes have no picture and the person hasn't said yes or no on this map: the page asks. On a design page: some screens aren't drawn yet. */
  | { state: 'offered' }
  /** The map has wireframes (a design page: drawings) that real screens could take the place of, if the person asks for it. */
  | { state: 'available' }
  /** Under way: the boxes still without their picture, and what is going on. */
  | { state: 'working'; waiting: string[]; text: string }
  | { state: 'failed'; text: string; /** Running the app didn't work, not drawing its screens. */ real?: true };

/** `next`, a map worked out from `start`, with the pictures that were put on the saved map in the meantime. */
export function keepScreens(start: CodeMap, saved: CodeMap, next: CodeMap): CodeMap {
  const had = new Map(start.nodes.map((n) => [n.id, JSON.stringify(n.screen)]));
  const since = new Map(saved.nodes.filter((n) => n.screen && had.get(n.id) !== JSON.stringify(n.screen)).map((n) => [n.id, n.screen!]));
  if (!since.size) return next;
  const pages = [...(next.pages ?? []), ...(saved.pages ?? []).filter((p) => !next.pages?.some((x) => x.id === p.id))];
  return { ...next, ...(pages.length ? { pages } : {}), nodes: next.nodes.map((n) => (since.has(n.id) ? { ...n, screen: since.get(n.id) } : n)) };
}

export function createPictures(o: {
  root: string;
  agent: Agent;
  model?: string;
  agentName: () => string;
  store: { get(id: string): StoredMap | null; save(m: StoredMap): void };
  /** Sends a changed map to the open pages. */
  publish: (m: StoredMap) => void;
  tell: (mapId: string, pictures: Pictures | null) => void;
  /** Stand-ins for running an app (tests, the preview). */
  tools?: RealScreensOptions['tools'];
  /** Keeps the app running afterwards for a map made for design work (`meta.ux`), whose pictures follow the code. */
  live?: Live;
  /** Draws the screens of a design page from their code. */
  drawings?: Drawings;
}) {
  const now = new Map<string, Pictures>();
  const running = new Map<string, AbortController>();
  const mapIdOf = (stored: StoredMap) => stored.meta.id;
  /** Whether a design page shows the running app: then new screens are pictured too. */
  const onReal = (stored: StoredMap) => stored.map.nodes.some((n) => n.screen?.kind === 'capture');
  const runnable = (map: CodeMap) => (o.tools?.find ?? appOf)(o.root, map).ok;

  const of = (stored: StoredMap): Pictures | null => {
    const going = now.get(stored.meta.id);
    if (going) return going;
    if (stored.meta.ux) {
      if (o.drawings?.undrawn(stored.map, mapIdOf(stored)).length) return { state: 'offered' };
      return screenBoxes(stored.map, true).length && runnable(stored.map) ? { state: 'available' } : null;
    }
    // Tried once is enough for a map.
    if (stored.meta.pictured === 'tried' || stored.map.view !== 'journey') return null;
    const bare = screenBoxes(stored.map).length > 0;
    if ((!bare && !screenBoxes(stored.map, true).length) || !runnable(stored.map)) return null;
    return { state: bare && !stored.meta.pictured ? 'offered' : 'available' };
  };
  const set = (mapId: string, p: Pictures | null) => {
    if (p) now.set(mapId, p);
    else now.delete(mapId);
    const stored = o.store.get(mapId);
    o.tell(mapId, p ?? (stored && of(stored)));
  };

  /**
   * Puts real screens on a map's boxes (`real`), then wireframes on those left without a picture; on a design page, a
   * drawing on every screen that has neither (and on those in `again`, whose code has changed).
   */
  async function run(mapId: string, session: string | null, real: boolean, again: readonly string[] = []): Promise<void> {
    const first = o.store.get(mapId);
    if (!first || running.has(mapId)) return;
    const stop = new AbortController();
    running.set(mapId, stop);
    const live = first.meta.ux ? o.live : undefined;
    // Real screens take the place of wireframes it has (they chose sketches before, or the map is an older one).
    const design = first.meta.ux ? o.drawings : undefined;
    const toDraw = (map: CodeMap) => (design ? screensOf(map).map((n) => n.id).filter((id) => again.includes(id) || design.undrawn(map, mapId).includes(id)) : []);
    let waiting = real || !design ? screenBoxes(first.map, real).map((b) => b.id) : toDraw(first.map);
    let text = '';
    const working = () => set(mapId, { state: 'working', waiting, text });
    const common = {
      root: o.root, agent: o.agent, model: o.model, agentName: o.agentName(), signal: stop.signal,
      onProgress: (p: { kind: string; text: string }) => {
        // What it reads on the way isn't news here; each stage is.
        if (p.kind !== 'status' || p.text === text || !running.has(mapId)) return;
        text = p.text;
        working();
      },
    };
    const save = (change: (latest: StoredMap) => StoredMap | null): boolean => {
      const latest = o.store.get(mapId);
      const next = latest && change(latest);
      if (!next) return false;
      o.store.save(next);
      o.publish(next);
      return true;
    };
    let failed: string | null = null;
    let notReal = false;
    /** Nobody took the work up (no agent listening): nothing was tried, so it is offered again. */
    let unheard = false;
    const spend = (cost: number) => {
      const latest = o.store.get(mapId);
      if (latest && cost) o.store.save({ ...latest, meta: { ...latest.meta, cost: latest.meta.cost + cost } });
    };
    const wrong = (err: unknown) => {
      unheard ||= !!(err as { unheard?: boolean })?.unheard;
      return err instanceof Error ? err.message : String(err);
    };
    working();
    try {
      let why: Record<string, string> = {};
      let shown = 0;
      if (real) {
        try {
          const r = await realScreens({
            ...common, map: first.map, session, replace: true, tools: o.tools,
            ...(live ? { whole: true, base: live.plan(mapId), hold: live.hold, keep: (stage, plan) => live.keep(mapId, stage, plan) } : {}),
            onShot(box, capture, highlight) {
              if (!save((latest) => {
                // On a design page nothing is marked: the whole screen is what it is about.
                const map = showCapture(latest.map, o.root, box, capture, live ? undefined : highlight);
                return map && { ...latest, map };
              })) return;
              shown++;
              waiting = waiting.filter((id) => id !== box);
              working();
            },
          });
          session = r.session;
          why = r.failed;
          spend(r.cost);
          if (!shown) failed = Object.values(r.failed).find(Boolean) ?? 'none of its screens could be reached with sample data';
        } catch (err) {
          failed = wrong(err);
        }
        notReal = !!design && !!failed;
      }
      const left = o.store.get(mapId);
      if (design) {
        waiting = left ? toDraw(left.map) : [];
        if (waiting.length && !stop.signal.aborted && !unheard) {
          try {
            const r = await design.draw(mapId, waiting, {
              session, signal: stop.signal, onProgress: common.onProgress,
              onDrawn(ids) {
                waiting = waiting.filter((id) => !ids.includes(id));
                working();
              },
            });
            spend(r.cost);
            const lost = Object.values(r.failed);
            if (lost.length) failed ??= `${lost.length === 1 ? 'One screen' : `${lost.length} screens`} couldn't be drawn: ${lost[0]}`;
          } catch (err) {
            const said = wrong(err);
            failed ??= said;
          }
        }
      } else if (left && !stop.signal.aborted && !unheard && !(real && first.meta.pictured) && screenBoxes(left.map).length) {
        waiting = screenBoxes(left.map).map((b) => b.id);
        try {
          const r = await sketchScreens({ ...common, session, map: left.map, why, latest: () => o.store.get(mapId)?.map ?? null });
          spend(r.cost);
          if (r.map) save((latest) => ({ ...latest, map: r.map! }));
        } catch (err) {
          const said = wrong(err);
          failed ??= said;
        }
      }
      if (!unheard && !stop.signal.aborted) {
        const latest = o.store.get(mapId);
        if (latest && (real || !design)) o.store.save({ ...latest, meta: { ...latest.meta, pictured: real ? 'tried' : 'sketches' } });
      }
    } finally {
      running.delete(mapId);
      if (stop.signal.aborted) now.delete(mapId);
      else set(mapId, failed ? { state: 'failed', text: failed, ...(notReal ? { real: true as const } : {}) } : null);
    }
  }

  return {
    of,
    run,
    /** Whether a map about to be made will get real screens (or may, once asked), so it is drawn without wireframes. */
    expected: () => mayRun(o.root) !== false && (o.tools?.can ?? canPicture)(o.root),
    /** Whether a new map's pictures can start without asking. */
    allowed: (stored: StoredMap) => (stored.meta.ux ? !!o.drawings : mayRun(o.root) === true) && of(stored)?.state === 'offered',
    /** What a design page's new screens need without asking: a picture where it shows the running app, else a drawing. */
    wanted(stored: StoredMap): 'real' | 'drawn' | null {
      if (running.has(stored.meta.id)) return null;
      if (onReal(stored) && mayRun(o.root) === true && screenBoxes(stored.map, true).length > 0 && runnable(stored.map)) return 'real';
      return o.drawings?.undrawn(stored.map, stored.meta.id).length ? 'drawn' : null;
    },
    /** Draws a design page's screens that have no drawing, and again those whose code has changed since. */
    drawAgain(stored: StoredMap) {
      now.delete(stored.meta.id);
      void run(stored.meta.id, stored.meta.explainerSession ?? stored.meta.makerSession, false, o.drawings?.stale(stored.meta.id) ?? []);
    },
    /** Their answer for this project, and what this map gets: its real screens, or wireframes. */
    choose(stored: StoredMap, real: boolean) {
      rememberMayRun(o.root, real);
      now.delete(stored.meta.id);
      void run(stored.meta.id, stored.meta.makerSession, real);
    },
    put(mapId: string) {
      if (now.get(mapId)?.state === 'failed') set(mapId, null);
    },
    busy: () => running.size > 0,
    stop() {
      for (const r of running.values()) r.abort();
    },
  };
}
