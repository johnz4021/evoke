// Drawings opened by Evoke itself, for the agent that made them: what it wrote is HTML, and what overlaps, is cut off or
// looks flat only shows once that is rendered; and whether a script works only once it runs. Done with the Chrome already
// on this machine, on the very page the person sees (server.ts serves it, with rules under which it reaches nothing).
// - `pictureDrawings`: pictures, of one the agent can first operate as a person would (`do`): clicks, drags, keys. The
//   values frames share go from one to the others here as they do on the page.
// - `tryDrawings`: each opened once before anybody sees it: does its script run, and how tall is what is in it.
import { FRAMES } from '@evoke/core';
import { findChrome, openChrome, type Chrome } from './chrome';
import type { Size } from './drawings';
import type { LookStep } from './schemas';

/** A drawing to open: the name it is served under, and, for one with a script, the values it starts with. */
export type ToSee = Size & { name: string; id: string; v: string; live: boolean };
type Values = Record<string, unknown>;
/** `notes`: what its script reported, or what couldn't be done in it. */
export type Looked = { problem: string } | { pictures: { name: string; png: string }[]; /** Asked for, and not pictured: too many at once. */ left: string[]; notes: string[]; /** What the frames share after what was done in them, where that changed. */ values?: Values };
export type Tried = { height: number; problems: string[] };

/** The most drawings pictured in one go, and the tallest a picture gets. */
export const MOST_SEEN = 8;
const TALLEST = 2000;
/** How long a drawing gets to be there, and its script to run to its end. */
const START_MS = 6000;
/** The longest everything drawn at once is tried for. */
const TRY_MS = 25_000;
/** And to answer to anything done in it. */
const BUSY_MS = 4000;
const STUCK = 'nothing happens in it any more: its script keeps the page busy';
const NO_CHROME = 'There is no Chrome, Edge or Brave on this computer to picture drawings with. Carry on without.';
/** Nothing it opens is anywhere but here. */
const ARGS = ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'];
const KEYS: Record<string, { key: string; code: string; n: number; text?: string }> = {
  space: { key: ' ', code: 'Space', n: 32, text: ' ' }, enter: { key: 'Enter', code: 'Enter', n: 13, text: '\r' }, escape: { key: 'Escape', code: 'Escape', n: 27 }, tab: { key: 'Tab', code: 'Tab', n: 9 },
  arrowleft: { key: 'ArrowLeft', code: 'ArrowLeft', n: 37 }, arrowup: { key: 'ArrowUp', code: 'ArrowUp', n: 38 }, arrowright: { key: 'ArrowRight', code: 'ArrowRight', n: 39 }, arrowdown: { key: 'ArrowDown', code: 'ArrowDown', n: 40 },
};
const keyOf = (name: string) => KEYS[name.toLowerCase() || 'space'] ?? KEYS[name === ' ' ? 'space' : ''] ?? { key: name, code: /^[a-z]$/i.test(name) ? `Key${name.toUpperCase()}` : /^\d$/.test(name) ? `Digit${name}` : name, n: name.toUpperCase().charCodeAt(0), ...(name.length === 1 ? { text: name } : {}) };
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const within = <T>(ms: number, p: Promise<T>, late: string): Promise<T> => {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new Error(late)), ms); })]).finally(() => clearTimeout(t));
};

/**
 * One browser for all of it, kept for a while after it was last needed: starting one takes longer than everything done in
 * it. Each drawing is in a tab with a profile of its own, closed when it has been looked at.
 */
const KEPT_MS = 90_000;
let kept: Promise<Chrome> | null = null;
let users = 0;
let letGo: ReturnType<typeof setTimeout> | undefined;
export function closeLooks() {
  clearTimeout(letGo);
  const was = kept;
  kept = null;
  void was?.then((c) => c.close(), () => {});
}
/** Has it ready for what is about to be drawn. */
export const warmLooks = (): void => { if (findChrome()) void withChrome(async () => {}).catch(() => {}); };
async function withChrome<T>(use: (chrome: Chrome) => Promise<T>): Promise<T> {
  users++;
  clearTimeout(letGo);
  try {
    if (kept && !(await kept.then((c) => c.alive(), () => false))) kept = null;
    kept ??= openChrome({ width: FRAMES.plain.width, height: FRAMES.plain.height, args: ARGS });
    return await use(await kept);
  } finally {
    if (!--users) (letGo = setTimeout(closeLooks, KEPT_MS)).unref?.();
  }
}

type Opened = { see: ToSee; tab: string; errors: string[]; told: string[]; tall: number };
/** Drawings open in tabs of one browser, the values they share going between them. */
async function openFrames(chrome: Chrome, address: (v: string) => string, values: Values, still = 'networkIdle') {
  const open = new Map<string, Opened>();
  const tabs = new Set<string>();
  const state = { values, set: false };
  const run = async (tab: string, expression: string) => {
    const r = (await within(BUSY_MS, chrome.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, tab), STUCK)) as { result?: { value?: unknown }; exceptionDetails?: { text?: string } };
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text ?? 'It failed.');
    return r.result?.value;
  };
  const give = (tab: string) => run(tab, `window.__evokeIn&&__evokeIn({type:'values',values:${JSON.stringify(state.values)}})`);
  const get = async (see: ToSee): Promise<Opened> => {
    const had = open.get(see.id);
    if (had) return had;
    const tab = await chrome.tab();
    tabs.add(tab);
    const o: Opened = { see, tab, errors: [], told: [], tall: 0 };
    await chrome.send('Emulation.setDeviceMetricsOverride', { width: see.width, height: still === 'load' && !see.live ? 40 : see.height, deviceScaleFactor: 1, mobile: false }, tab);
    // (A still one that is only measured is never less tall than the window, so that is small.)
    // Several are open at once, and each has to act as the one in front: what isn't seen isn't drawn, nor told where the pointer went.
    await chrome.send('Emulation.setFocusEmulationEnabled', { enabled: true }, tab);
    await chrome.send('Page.setLifecycleEventsEnabled', { enabled: true }, tab);
    let ready = () => {};
    const there = new Promise<void>((resolve) => { ready = resolve; });
    let loader: unknown;
    chrome.on(tab, (method, p) => {
      if (method === 'Page.lifecycleEvent' && !see.live) {
        // Quiet (`networkIdle`) once its pictures and fonts are in; a drawing asks for nothing else.
        if (p.name === 'init') loader = p.loaderId;
        if (p.name === still && p.loaderId === loader) ready();
      }
      if (method !== 'Runtime.bindingCalled' || p.name !== '__evokeOut') return;
      const m = JSON.parse(String(p.payload)) as { type: string; height?: number; message?: string; text?: string; values?: Values };
      if (m.type === 'hello') void give(tab).catch(() => {});
      else if (m.type === 'ready') { o.tall = m.height ?? 0; ready(); }
      else if (m.type === 'size') o.tall = m.height ?? o.tall;
      else if (m.type === 'error' && m.message && !o.errors.includes(m.message)) o.errors.push(m.message);
      else if (m.type === 'tell' && m.text) o.told.push(m.text);
      else if (m.type === 'set' && m.values) {
        state.values = { ...state.values, ...m.values };
        state.set = true;
        for (const other of open.values()) if (other !== o && other.see.live) void give(other.tab).catch(() => {});
      }
    });
    if (see.live) {
      await chrome.send('Runtime.enable', {}, tab);
      await chrome.send('Runtime.addBinding', { name: '__evokeOut' }, tab);
    }
    const went = (await chrome.send('Page.navigate', { url: address(see.v) }, tab)) as { errorText?: string };
    if (went.errorText) throw new Error(`The drawing couldn't be opened (${went.errorText}).`);
    open.set(see.id, o);
    if (see.live) await within(START_MS, there, `its script didn't run to its end within ${START_MS / 1000} seconds: something in it never stops, or waits at the top level`);
    else {
      await Promise.race([there, wait(5000)]);
      const size = (await chrome.send('Page.getLayoutMetrics', {}, tab)) as { cssContentSize?: { height?: number } };
      o.tall = Math.ceil(size.cssContentSize?.height ?? see.height);
    }
    return o;
  };
  const shoot = async (o: Opened): Promise<string> => {
    const tall = Math.min(TALLEST, Math.max(o.see.height, o.tall));
    const shot = (await within(8000, chrome.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: o.see.width, height: tall, scale: 1 } }, o.tab), 'it couldn\'t be pictured: its script keeps the page busy')) as { data: string };
    return shot.data;
  };
  return { get, run, give, shoot, state, all: () => [...open.values()], shut: () => Promise.all([...tabs].map((t) => chrome.shut(t))) };
}

/** Each drawing opened once, all at the same time: whether its script runs, and how tall what is in it is. Null without a browser. */
export async function tryDrawings(all: readonly ToSee[], address: (v: string) => string, values: Values): Promise<Map<string, Tried> | null> {
  if (!all.length || !findChrome()) return null;
  // Nothing they wait for is worth more than this: then it is shown untried.
  return within(TRY_MS, withChrome(async (chrome) => {
    const out = new Map<string, Tried>();
    await Promise.all(all.map(async (see) => {
      // On its own, so that one that never ends holds nothing up, and none sets what another starts with.
      const frames = await openFrames(chrome, address, values, 'load');
      try {
        const o = await frames.get(see);
        // What goes wrong as it draws itself for the first times counts too.
        if (see.live) await wait(250);
        out.set(see.id, { height: Math.ceil(o.tall), problems: o.errors.map((e) => `its script fails: ${e}`) });
      } catch (e) {
        const of = frames.all()[0];
        out.set(see.id, { height: 0, problems: [...(of?.errors.map((x) => `its script fails: ${x}`) ?? []), e instanceof Error ? e.message : String(e)] });
      } finally {
        void frames.shut();
      }
    }));
    return out;
  }), 'Trying it took too long.').catch(() => null);
}

export async function pictureDrawings(all: readonly ToSee[], address: (v: string) => string, o: { values?: Values; /** Everything `do` can name, besides what is pictured. */ among?: readonly ToSee[]; do?: readonly LookStep[] } = {}): Promise<Looked> {
  if (!findChrome()) return { problem: NO_CHROME };
  const some = all.slice(0, MOST_SEEN);
  return withChrome(async (chrome) => {
    const frames = await openFrames(chrome, address, o.values ?? {});
    try {
    const pictures: { name: string; png: string }[] = [];
    const notes: string[] = [];
    let at = some.find((s) => s.live) ?? some[0]!;
    // Those that are pictured are there from the start, so they hear what is set in another.
    if (o.do?.length) for (const s of some) await frames.get(s).catch((e: Error) => notes.push(`${s.name}: ${e.message}`));
    for (const [i, step] of (o.do ?? []).entries()) {
      const say = (why: string) => notes.push(`Step ${i + 1}: ${why}`);
      if (step.screen) {
        const to = [...all, ...(o.among ?? [])].find((s) => s.id === step.screen);
        if (!to) { say(`there is no \`${step.screen}\` to do that in`); break; }
        at = to;
      }
      try {
        const f = await frames.get(at);
        const mouse = (type: string, x: number, y: number, more = {}) => within(BUSY_MS, chrome.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', ...more }, f.tab), STUCK);
        const place = async (what: string) => {
          if (!at.live) throw new Error(`${at.name} has no script, so there is nothing to operate in it`);
          const r = (await frames.run(f.tab, `(()=>{const r=__evokeAt(${JSON.stringify(what)});return r&&{x:r.x+r.w/2,y:r.y+r.h/2}})()`)) as { x: number; y: number } | null;
          if (!r) throw new Error(`there is no "${what}" in ${at.name}`);
          return r;
        };
        if (step.set) {
          frames.state.values = { ...frames.state.values, ...step.set };
          frames.state.set = true;
          for (const other of frames.all()) if (other.see.live) await frames.give(other.tab);
        }
        if (step.click) {
          const p = await place(step.click);
          await mouse('mouseMoved', p.x, p.y);
          await mouse('mousePressed', p.x, p.y, { buttons: 1, clickCount: 1 });
          if (step.hold) await wait(step.hold);
          await mouse('mouseReleased', p.x, p.y, { clickCount: 1 });
        }
        if (step.drag) {
          const from = await place(step.drag);
          const to = step.to ? await place(step.to) : { x: from.x + (step.by?.[0] ?? 0), y: from.y + (step.by?.[1] ?? 0) };
          await mouse('mouseMoved', from.x, from.y);
          await mouse('mousePressed', from.x, from.y, { buttons: 1, clickCount: 1 });
          for (let n = 1; n <= 12; n++) await mouse('mouseMoved', from.x + ((to.x - from.x) * n) / 12, from.y + ((to.y - from.y) * n) / 12, { buttons: 1 });
          await mouse('mouseReleased', to.x, to.y, { clickCount: 1 });
        }
        if (step.type) await chrome.send('Input.insertText', { text: step.type }, f.tab);
        if (step.key) {
          const k = keyOf(step.key);
          const key = (type: string) => chrome.send('Input.dispatchKeyEvent', { type, key: k.key, code: k.code, windowsVirtualKeyCode: k.n, ...(type === 'keyDown' && k.text ? { text: k.text } : {}) }, f.tab);
          await key('keyDown');
          await wait(step.hold ?? 40);
          await key('keyUp');
        }
        // The frames around it hear of it, and are drawn again, before anything else.
        await wait(step.wait ?? 80);
        if (step.see) pictures.push({ name: `${at.name}, after step ${i + 1}`, png: await frames.shoot(f) });
      } catch (e) {
        say(e instanceof Error ? e.message : String(e));
        break;
      }
    }
    for (const s of some) {
      try {
        const f = await frames.get(s);
        if (s.live && !o.do?.length) await wait(250);
        pictures.push({ name: s.name, png: await frames.shoot(f) });
      } catch (e) {
        notes.push(`${s.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    for (const f of frames.all()) {
      notes.push(...f.errors.map((e) => `${f.see.name}: its script reports: ${e}`), ...f.told.slice(-6).map((t) => `${f.see.name} told: ${t}`));
    }
    return { pictures, left: all.slice(MOST_SEEN).map((s) => s.name), notes, ...(frames.state.set ? { values: frames.state.values } : {}) };
    } finally {
      void frames.shut();
    }
  });
}
