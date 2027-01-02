// What runs in a drawing that has a script, beside that script (the server puts both in its document, frame-page.ts). The
// document has no origin and reaches nothing, so the page around it can't look inside: this measures it, says what in it
// can be pointed at, and passes on the values it shares with the other frames. To the script it is `evoke`:
//   evoke.values            what the frames of this version share, by name
//   evoke.on(fn)            fn(values), now and after every change, whoever made it: where a frame draws itself
//   evoke.set({ name: v })  changes some of them, in every frame
//   evoke.tell(words)       something that happened here worth knowing; goes with the next thing the person says
//   evoke.parts(fn)         fn returns [{ name, x, y, w, h }]: what can be pointed at in what is drawn as pixels
// Built on its own into dist/frame.js, a plain script.
import { findPart, partsOf, type Part } from './drawn-parts';
import type { FromFrame, ToFrame, Values } from './frame-talk';
import { bestMatch } from './ux-look';

type Own = { name: string; x: number; y: number; w: number; h: number };
type Inside = Window & {
  /** Set where Evoke itself looks at a drawing (server/src/look.ts), with no page around it. */
  __evokeOut?: (m: string) => void;
  __evokeIn?: (m: ToFrame) => void;
  __evokeAt?: (what: string) => { x: number; y: number; w: number; h: number } | null;
  __evokeBoot?: (script: string) => void;
  __evokeDone?: () => void;
  evoke?: unknown;
};
const here = window as Inside;
const direct = here.__evokeOut;
const post = (m: FromFrame) => (direct ? direct(JSON.stringify(m)) : parent.postMessage({ evoke: m }, '*'));

let values: Values = {};
let started = false;
let script: string | null = null;
let own: (() => Own[]) | null = null;
let marks: { on: string[]; hint: string | null } = { on: [], hint: null };
let wantsParts = false;
const heard = new Set<(v: Values) => void>();
/** Each value as it was last set or heard. Not the values themselves: a script may change those in place before it sets them. */
let known = new Map<string, string>();
const written = (v: unknown) => JSON.stringify(v) ?? 'null';
const know = (v: Values) => { known = new Map(Object.entries(v).map(([k, x]) => [k, written(x)])); };
const wrong = (e: unknown) => {
  const words = e instanceof Error ? `${e.message}${/<anonymous>:(\d+)/.exec(e.stack ?? '')?.[1] ? ` (line ${/<anonymous>:(\d+)/.exec(e.stack ?? '')![1]} of its script)` : ''}` : String(e);
  if (/ResizeObserver loop/.test(words)) return;
  post({ type: 'error', message: words.slice(0, 500) });
  // It ends here, then: what it did until now is what there is to see.
  if (started) done();
};
const hear = (fn: (v: Values) => void) => { try { fn(values); } catch (e) { wrong(e); } };
const changed = () => { for (const fn of [...heard]) hear(fn); };

/** What was set here since it was last passed on: a drag sets things more often than anyone can see. */
let due: Values | null = null;
const pass = () => { if (due) { post({ type: 'set', values: due, byHand: navigator.userActivation?.hasBeenActive ?? true }); due = null; } };

here.evoke = {
  get values() { return values; },
  on(fn: (v: Values) => void) { heard.add(fn); hear(fn); return () => heard.delete(fn); },
  set(what: Values | string, value?: unknown) {
    // A copy: what the script goes on changing isn't said until it is set again.
    const set = JSON.parse(JSON.stringify(typeof what === 'string' ? { [what]: value ?? null } : what)) as Values;
    if (Object.entries(set).every(([k, v]) => known.get(k) === written(v))) return;
    values = { ...values, ...set };
    know(values);
    if (!due) setTimeout(pass, 16);
    due = { ...due, ...set };
    changed();
  },
  tell: (words: unknown) => post({ type: 'tell', text: String(words).slice(0, 300) }),
  parts: (fn: () => Own[]) => { own = fn; },
};

// ---------------------------------------------------------------- what the page asks of it
const ownParts = (): Part[] => {
  try {
    return (own?.() ?? []).filter((p) => p.w > 0 && p.h > 0).map((p) => ({ tag: 'named', text: String(p.name).slice(0, 80), x: p.x, y: p.y, w: p.w, h: p.h }));
  } catch (e) {
    wrong(e);
    return [];
  }
};
const find = (what: string) => {
  const mine = ownParts();
  const p = mine[bestMatch(mine.map((x) => x.text), what)];
  return p ? { x: p.x, y: p.y, w: p.w, h: p.h } : findPart(document, what);
};
const height = () => {
  const body = document.body;
  // Its own height, not that of the frame around it, which only ever grows.
  return Math.ceil(Math.max(body.scrollHeight, body.offsetHeight));
};
let said = '';
const look = () => {
  const m: FromFrame = { type: 'size', height: height(), found: [...new Set([...marks.on, ...(marks.hint ? [marks.hint] : [])])].flatMap((w) => find(w) ?? []), ...(wantsParts ? { parts: [...partsOf(document), ...ownParts()] } : {}) };
  const now = JSON.stringify(m);
  if (now !== said) { said = now; post(m); }
};
let looking = 0;
const lookSoon = () => { if (!looking) looking = window.setTimeout(() => { looking = 0; look(); }, 120); };

/** Its script ran to its end, whatever that still waits for by itself; or it failed. */
let isDone = false;
function done() {
  if (isDone) return;
  isDone = true;
  new MutationObserver(lookSoon).observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
  new ResizeObserver(lookSoon).observe(document.body);
  void document.fonts.ready.then(() => { post({ type: 'ready', height: height() }); look(); });
}
here.__evokeDone = done;

function begin(first: Values) {
  values = first;
  know(first);
  started = true;
  // A module: strict, its names its own, and `await` works in it.
  const el = document.createElement('script');
  el.type = 'module';
  el.textContent = `${script ?? ''}\n;window.__evokeDone();`;
  document.body.append(el);
}

const listen = (m: ToFrame) => {
  if (m.type === 'values') {
    if (!started) return begin(m.values);
    if (Object.keys(m.values).length === known.size && Object.entries(m.values).every(([k, v]) => known.get(k) === written(v))) return;
    values = m.values;
    know(values);
    changed();
    lookSoon();
  } else if (m.type === 'marks') {
    marks = { on: m.on, hint: m.hint };
    look();
  } else if (m.type === 'parts') {
    wantsParts = m.on;
    look();
  }
};
if (direct) {
  here.__evokeIn = listen;
  here.__evokeAt = find;
} else addEventListener('message', (e) => { if (e.source === parent && (e.data as { evoke?: ToFrame } | null)?.evoke) listen((e.data as { evoke: ToFrame }).evoke); });

addEventListener('error', (e) => wrong(e.error ?? (e.lineno ? `${e.message} (line ${e.lineno} of its script)` : e.message)));
addEventListener('unhandledrejection', (e) => wrong(e.reason));
if (!direct) {
  // The canvas is moved with the wheel wherever the pointer is; what scrolls in here scrolls first.
  addEventListener('wheel', (e) => {
    if (e.defaultPrevented) return;
    for (let el = e.target as Element | null; el && el !== document.documentElement; el = el.parentElement) {
      if (!e.ctrlKey && el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return;
    }
    e.preventDefault();
    post({ type: 'wheel', dx: e.deltaX, dy: e.deltaY, x: e.clientX, y: e.clientY, pinch: e.ctrlKey || e.metaKey });
  }, { passive: false });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented) post({ type: 'escape' }); });
}

here.__evokeBoot = (s) => {
  script = s;
  post({ type: 'hello' });
};
