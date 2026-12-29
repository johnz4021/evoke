// How a flow's screens come to be shown, as the server runs it: they are drawn from the code (drawings.ts), whatever the
// app is written in, as soon as the flow is there. Running the app to picture its own screens (real-screens.ts) is on
// offer where that works; the page says what it means, and asking for it is the yes for this project (app-consent.ts),
// since it runs the project's code. Things can be said meanwhile, so every picture goes on the flow as it is saved then.
import type { CodeMap } from '@illuminate/core';
import type { Agent } from './agent';
import { mayRun, rememberMayRun } from './app-consent';
import { screensOf, type Drawings } from './drawings';
import type { Live } from './live';
import { appOf, realScreens, screenBoxes, showCapture, type RealScreensOptions } from './real-screens';
import type { StoredMap } from './store';

export type Pictures =
  /** Some screens aren't drawn yet. */
  | { state: 'offered' }
  /** All are drawn, and the running app's own could take their place, if the person asks for it. */
  | { state: 'available' }
  /** Under way: the screens still to come, and what is going on. */
  | { state: 'working'; waiting: string[]; text: string }
  | { state: 'failed'; text: string; /** Running the app didn't work, not drawing its screens. */ real?: true };

export function createPictures(o: {
  root: string;
  agent: Agent;
  model?: string;
  agentName: () => string;
  store: { get(id: string): StoredMap | null; save(m: StoredMap): void };
  /** Sends a changed flow to the open pages. */
  publish: (m: StoredMap) => void;
  tell: (mapId: string, pictures: Pictures | null) => void;
  /** Stand-ins for running an app (tests, the preview). */
  tools?: RealScreensOptions['tools'];
  /** Keeps the app running afterwards, so its pictures follow the code. */
  live: Live;
  /** Draws the screens from their code. */
  drawings: Drawings;
}) {
  const now = new Map<string, Pictures>();
  const running = new Map<string, AbortController>();
  /** Whether a flow shows the running app: then new screens are pictured too. */
  const onReal = (stored: StoredMap) => stored.map.nodes.some((n) => n.screen?.kind === 'capture');
  const runnable = (map: CodeMap) => (o.tools?.find ?? appOf)(o.root, map).ok;

  const of = (stored: StoredMap): Pictures | null => {
    const going = now.get(stored.meta.id);
    if (going) return going;
    if (o.drawings.undrawn(stored.map, stored.meta.id).length) return { state: 'offered' };
    return screenBoxes(stored.map).length && runnable(stored.map) ? { state: 'available' } : null;
  };
  const set = (mapId: string, p: Pictures | null) => {
    if (p) now.set(mapId, p);
    else now.delete(mapId);
    const stored = o.store.get(mapId);
    o.tell(mapId, p ?? (stored && of(stored)));
  };

  /**
   * Puts the running app's own screens on a flow (`real`), then a drawing on every screen that has neither (and on
   * those in `again`, whose code has changed).
   */
  async function run(mapId: string, session: string | null, real = false, again: readonly string[] = []): Promise<void> {
    const first = o.store.get(mapId);
    if (!first || running.has(mapId)) return;
    const stop = new AbortController();
    running.set(mapId, stop);
    const toDraw = (map: CodeMap) => screensOf(map).map((n) => n.id).filter((id) => again.includes(id) || o.drawings.undrawn(map, mapId).includes(id));
    let waiting = real ? screenBoxes(first.map).map((b) => b.id) : toDraw(first.map);
    let text = '';
    const working = () => set(mapId, { state: 'working', waiting, text });
    const onProgress = (p: { kind: string; text: string }) => {
      // What it reads on the way isn't news here; each stage is.
      if (p.kind !== 'status' || p.text === text || !running.has(mapId)) return;
      text = p.text;
      working();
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
      if (real) {
        try {
          const r = await realScreens({
            root: o.root, agent: o.agent, model: o.model, agentName: o.agentName(), signal: stop.signal, onProgress, tools: o.tools,
            map: first.map, session, base: o.live.plan(mapId), hold: o.live.hold, keep: (stage, plan) => o.live.keep(mapId, stage, plan),
            onShot(box, capture) {
              const latest = o.store.get(mapId);
              const map = latest && showCapture(latest.map, o.root, box, capture);
              if (!map) return;
              const next = { ...latest, map };
              o.store.save(next);
              o.publish(next);
              waiting = waiting.filter((id) => id !== box);
              working();
            },
          });
          session = r.session;
          spend(r.cost);
          if (!r.shown.length) failed = Object.values(r.failed).find(Boolean) ?? 'none of its screens could be reached with sample data';
        } catch (err) {
          failed = wrong(err);
        }
        notReal = !!failed;
      }
      const left = o.store.get(mapId);
      waiting = left ? toDraw(left.map) : [];
      if (waiting.length && !stop.signal.aborted && !unheard) {
        try {
          const r = await o.drawings.draw(mapId, waiting, {
            session, signal: stop.signal, onProgress,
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
    } finally {
      running.delete(mapId);
      if (stop.signal.aborted) now.delete(mapId);
      else set(mapId, failed ? { state: 'failed', text: failed, ...(notReal ? { real: true as const } : {}) } : null);
    }
  }

  return {
    of,
    run,
    /** What a flow's new screens need without asking: a picture where it shows the running app, else a drawing. */
    wanted(stored: StoredMap): 'real' | 'drawn' | null {
      if (running.has(stored.meta.id)) return null;
      if (onReal(stored) && mayRun(o.root) === true && screenBoxes(stored.map).length > 0 && runnable(stored.map)) return 'real';
      return o.drawings.undrawn(stored.map, stored.meta.id).length ? 'drawn' : null;
    },
    /** Draws the screens that have no drawing, and again those whose code has changed since. */
    drawAgain(stored: StoredMap) {
      now.delete(stored.meta.id);
      void run(stored.meta.id, stored.meta.explainerSession ?? stored.meta.makerSession, false, o.drawings.stale(stored.meta.id));
    },
    /** They asked for the running app's own screens, which is their yes for this project. */
    runApp(stored: StoredMap) {
      rememberMayRun(o.root, true);
      now.delete(stored.meta.id);
      void run(stored.meta.id, stored.meta.makerSession, true);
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
