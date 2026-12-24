// The pictures of an app illuminate is running privately (app-run.ts): each screen in a browser profile of its own,
// with its sample replies in place of the network. A picture is kept only when the app ended up at the address it
// should, shows the words that mark that screen, and reported no error: an app sends people elsewhere, or shows an
// error page, without saying so, and a picture of the wrong screen is worse than none.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { openChrome, type Chrome } from './chrome';
import { replyFor, type AppPlan, type Asked, type Reply, type ScreenPlan } from './app-plan';
import type { RunningApp, WebApp } from './app-run';
import { CAPTURE_HEIGHT, CAPTURE_WIDTH, readTab, type Shot } from './screens';

export type ScreenResult = {
  box: string;
  /** The picture, when it is the right screen. */
  shot: Shot | null;
  /** The right screen, as far as can be seen, with some of its sample data missing: used when a fix doesn't help. */
  nearly: Shot | null;
  /**
   * The right address, with no error and everything asked for answered, but not the words that should be there. On its
   * own that isn't enough to use it; when the code has just changed, the words may have too (live.ts).
   */
  reworded?: Shot | null;
  /** Why not, for Claude to fix. */
  problems: string[];
  /** Requests the app made that had no sample reply ("GET /api/runs"); they were answered 404. */
  missing: string[];
  /** Where the app ended up, and the words it shows there. */
  at: string;
  text: string;
};

const NOTHING: Reply = { status: 404, type: 'application/json', body: '{"message":"not found"}' };
const squash = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
const trimmed = (p: string) => (p.length > 1 ? p.replace(/\/+$/, '') : p);
/** A plain grey picture, in place of one from the internet. */
const GREY = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="100%" height="100%" fill="#c9ccd1"/></svg>').toString('base64');

/** Live connections open and stay quiet: nothing on the other end. The dev server's own reload socket is left alone. */
const QUIET_SOCKETS = `(() => {
  const Real = window.WebSocket;
  const quiet = (url) => { const t = new EventTarget(); Object.assign(t, { url: String(url), readyState: 0, bufferedAmount: 0, send() {}, close() { t.readyState = 3; } });
    setTimeout(() => { t.readyState = 1; const e = new Event('open'); t.onopen && t.onopen(e); t.dispatchEvent(e); }, 0); return t; };
  window.WebSocket = function (url, protocols) { const own = new URL(url, location.href); return own.host === location.host && (/_next|__/.test(own.pathname) || [].concat(protocols || []).some((p) => /^vite/.test(p))) ? new Real(url, protocols) : quiet(url); };
  Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3, prototype: Real.prototype });
  window.EventSource = function (url) { return quiet(url); };
})()`;

/** Runs in the page: whether the framework is showing its error screen, and what it says. */
const ERROR_SHOWN = `(() => {
  const next = [...document.querySelectorAll('nextjs-portal')].map((p) => p.shadowRoot && p.shadowRoot.querySelector('[role=dialog]')).find(Boolean);
  const vite = document.querySelector('vite-error-overlay');
  const said = next ? next.innerText : vite && vite.shadowRoot ? vite.shadowRoot.textContent : '';
  return (said || '').replace(/\\s+/g, ' ').trim().slice(0, 300);
})()`;
/** Hides the dev server's own badge and overlays, which the app's users never see. */
const HIDE_DEV = `(() => { const s = document.createElement('style'); s.textContent = 'nextjs-portal, vite-error-overlay, #__next-build-watcher { display: none !important }'; document.head && document.head.append(s); })()`;

/** Runs in the page: every word on it, and what its fields hold or suggest. */
const ALL_WORDS = `document.body ? document.body.innerText + ' ' + [...document.querySelectorAll('input, textarea, select, img, [aria-label]')].map((e) => [e.type === 'password' ? '' : e.value, e.placeholder, e.getAttribute('aria-label'), e.alt].filter(Boolean).join(' ')).join(' ') : ''`;
/** How long a page that shows what it should may go on loading before it is pictured anyway. */
const GRACE = 2500;
/** Runs in the page: scrolls the smallest thing with these words into view, if it isn't; whether there is one. */
const bringIntoView = (words: string) => `(() => {
  const want = ${JSON.stringify(squash(words))};
  const squash = (s) => (s || '').replace(/\\s+/g, ' ').trim().toLowerCase();
  const found = [...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && squash(el.innerText).includes(want); }).sort((a, b) => squash(a.innerText).length - squash(b.innerText).length)[0];
  if (!found) return false;
  const r = found.getBoundingClientRect();
  if (r.top < 0 || r.bottom > innerHeight - 40) found.scrollIntoView({ block: r.height > innerHeight / 2 ? 'start' : 'center' });
  return true;
})()`;

/** Runs in the page: does one step, on the visible thing with these words; returns what went wrong, or ''. */
export const doStep = (step: { do: string; on: string; value?: string }) => `(() => {
  const want = ${JSON.stringify(squash(step.on))}, value = ${JSON.stringify(step.value ?? '')}, kind = ${JSON.stringify(step.do)};
  const squash = (s) => (s || '').replace(/\\s+/g, ' ').trim().toLowerCase();
  const seen = (el) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && getComputedStyle(el).visibility !== 'hidden'; };
  const words = (el) => [el.innerText, el.getAttribute('aria-label'), el.getAttribute('placeholder'), el.getAttribute('title'), el.getAttribute('name'), el.id, ...(el.labels ? [...el.labels].map((l) => l.innerText) : []), el.type === 'submit' || el.type === 'button' ? el.value : ''].map(squash).filter(Boolean);
  // The page's own thing before the menu's: a "Book" button, not the "Book" link in the header every page has.
  const menu = (el) => !!el.closest('nav, header, footer, [role=navigation], [role=banner]');
  const first = (list) => list.find((el) => !menu(el)) || list[0];
  const pick = (list) => first(list.filter((el) => words(el).includes(want))) || list.filter((el) => words(el).some((w) => w.includes(want))).sort((a, b) => (a.innerText || '').length - (b.innerText || '').length || menu(a) - menu(b))[0];
  if (kind === 'wait') return words(document.body).some((w) => w.includes(want)) ? '' : '"' + want + '" never appeared';
  if (kind === 'upload') {
    const inputs = [...document.querySelectorAll('input[type=file]')];
    const to = pick(inputs) || inputs[0];
    if (!to) return 'there is no place to upload a file';
    const name = value || 'document.pdf';
    const files = new DataTransfer();
    files.items.add(new File(['sample'], name, { type: /pdf$/i.test(name) ? 'application/pdf' : /csv$/i.test(name) ? 'text/csv' : /jpe?g$/i.test(name) ? 'image/jpeg' : /png$/i.test(name) ? 'image/png' : 'text/plain' }));
    to.files = files.files;
    to.dispatchEvent(new Event('input', { bubbles: true }));
    to.dispatchEvent(new Event('change', { bubbles: true }));
    return '';
  }
  if (kind === 'click') {
    const el = pick([...document.querySelectorAll('button, a, [role=button], [role=tab], [role=link], [role=menuitem], [role=option], input[type=submit], input[type=button], input[type=checkbox], input[type=radio], label, summary')].filter(seen)) || pick([...document.querySelectorAll('body *')].filter((e) => seen(e) && e.children.length === 0));
    if (!el) return 'there is nothing to click that says "' + want + '"';
    el.scrollIntoView({ block: 'center' });
    if (el.disabled) return '"' + want + '" is there but can\\'t be clicked yet';
    el.click();
    return '';
  }
  const el = pick([...document.querySelectorAll('input, textarea, select, [contenteditable=true]')].filter(seen));
  if (!el) return 'there is no field called "' + want + '"';
  el.focus();
  if (el.isContentEditable) el.textContent = value;
  else {
    const given = el.tagName === 'SELECT' ? ([...el.options].find((o) => squash(o.text) === squash(value) || o.value === value) || {}).value : value;
    if (given === undefined) return '"' + want + '" has no choice "' + value + '"';
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, given);
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return '';
})()`;

export type Shots = {
  /** What the app's server asks for goes to the replies of the screen being pictured (`startApp`'s `answer`). */
  answer(asked: Asked): Reply;
  /** One screen at a time, since the app's server can't tell which screen it is asking for. */
  take(app: RunningApp, screen: ScreenPlan, shared: AppPlan['replies'], whole?: boolean): Promise<ScreenResult>;
  /** Opens the browser ahead of the first screen. */
  ready(): Promise<void>;
  close(): void;
};

export function createShots(o: { app: WebApp; at: string; /** Opens the browser (tests pass a stand-in). */ open?: typeof openChrome }): Shots {
  let chrome: Promise<Chrome> | null = null;
  const open = (): Promise<Chrome> => {
    chrome ??= (o.open ?? openChrome)({ width: CAPTURE_WIDTH, height: CAPTURE_HEIGHT, args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
    // One that didn't start is tried again for the next screen.
    chrome.catch(() => (chrome = null));
    return chrome;
  };
  let now: { own: AppPlan['replies']; shared: AppPlan['replies']; missing: Set<string> } | null = null;
  const reply = (asked: Asked): Reply | null => {
    if (!now) return null;
    const r = replyFor(asked, now.own, now.shared);
    if (!r) now.missing.add(`${asked.method} ${asked.url.replace(/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/, '').slice(0, 160)}`);
    return r;
  };
  /** A file the app serves as it is (`public/`): asked for by its code, but not a question for a server. */
  const isFile = (p: string) => {
    const pub = path.join(o.at, path.posix.relative(o.app.copy || '.', o.app.dir || '.'), 'public');
    const f = path.join(pub, decodeURIComponent(p));
    return f.startsWith(pub + path.sep) && fs.existsSync(f) && fs.statSync(f).isFile();
  };

  return {
    // The framework's own questions (is there a newer version?) aren't the app's.
    answer: (asked) => (/registry\.npmjs\.org|telemetry\./.test(asked.url) ? NOTHING : reply(asked) ?? NOTHING),
    ready: () => open().then(() => {}),
    close() {
      void chrome?.then((c) => c.close(), () => {});
      chrome = null;
    },
    async take(app, screen, shared, whole = false) {
      const result: ScreenResult = { box: screen.box, shot: null, nearly: null, problems: [], missing: [], at: '', text: '' };
      const missing = new Set<string>();
      now = { own: screen.replies ?? [], shared, missing };
      const c = await open();
      const tab = await c.tab();
      const evaluate = async (expression: string) => ((await c.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, tab)) as { result?: { value?: unknown } }).result?.value;

      const busy = new Set<string>();
      let last = Date.now();
      let status = 0;
      const thrown: string[] = [];
      const logged: string[] = [];
      const warned: string[] = [];
      c.on(tab, (method, p) => {
        // A worker's script (blob:) never reports that it finished, and isn't the network.
        if (method === 'Network.requestWillBeSent' && !['WebSocket', 'EventSource'].includes(String(p.type)) && /^https?:/.test((p.request as { url: string }).url)) {
          busy.add(String(p.requestId));
          last = Date.now();
        }
        if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') {
          busy.delete(String(p.requestId));
          last = Date.now();
        }
        if (method === 'Network.responseReceived' && p.type === 'Document') status = (p.response as { status: number }).status;
        if (method === 'Runtime.exceptionThrown') thrown.push(String((p.exceptionDetails as { exception?: { description?: string } })?.exception?.description ?? '').split('\n')[0]!.slice(0, 200));
        // Many apps catch their own errors and only write them down.
        if (method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(String(p.type))) {
          const said = (p.args as { value?: unknown; description?: string }[] | undefined ?? []).map((a) => String(a.description ?? a.value ?? '').split('\n').slice(0, 2).join(' ')).join(' ').trim();
          if (said) (p.type === 'error' ? logged : warned).push(said.slice(0, 250));
        }
        if (method === 'Fetch.requestPaused') void paused(p as unknown as Paused).catch(() => {});
      });
      type Paused = { requestId: string; resourceType: string; request: { url: string; method: string; headers: Record<string, string>; postData?: string } };
      const paused = async (p: Paused) => {
        const { url, method, headers } = p.request;
        const go = () => c.send('Fetch.continueRequest', { requestId: p.requestId }, tab);
        const give = (r: Reply, base64?: string) =>
          c.send('Fetch.fulfillRequest', {
            requestId: p.requestId, responseCode: r.status, body: base64 ?? Buffer.from(r.body).toString('base64'),
            responseHeaders: Object.entries({ 'content-type': r.type, 'access-control-allow-origin': headers.Origin ?? headers.origin ?? '*', 'access-control-allow-credentials': 'true', 'access-control-allow-headers': '*, authorization, content-type, apikey, x-client-info', 'access-control-allow-methods': '*' }).map(([name, value]) => ({ name, value })),
          }, tab);
        if (!/^https?:/.test(url)) return go();
        const u = new URL(url);
        const ours = u.origin === app.origin;
        const picture = () => give({ status: 200, type: 'image/svg+xml', body: '' }, GREY);
        if (p.resourceType === 'Image' || p.resourceType === 'Media') {
          const elsewhere = !ours || (u.pathname === '/_next/image' && /^https?:/.test(u.searchParams.get('url') ?? ''));
          return elsewhere ? picture() : go();
        }
        const asks = ['XHR', 'Fetch', 'Ping', 'Preflight'].includes(p.resourceType);
        if (!asks) return ours ? go() : c.send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' }, tab);
        if (method === 'OPTIONS' && !ours) return give({ status: 204, type: 'text/plain', body: '' });
        // The framework's own traffic: modules, reloads, the next page, and a server action (the app's server runs it).
        const names = Object.keys(headers).map((h) => h.toLowerCase());
        if (ours && (/^\/(_next|__nextjs|@|node_modules\/|src\/)/.test(u.pathname) || u.searchParams.has('_rsc') || names.includes('rsc') || names.includes('next-action'))) return go();
        const r = replyFor({ method, url, body: p.request.postData ?? '' }, now?.own ?? [], now?.shared ?? []);
        if (r) return give(r);
        if (ours && method === 'GET' && isFile(u.pathname)) return go();
        return give(reply({ method, url, body: p.request.postData ?? '' }) ?? NOTHING);
      };

      const wanted = screen.shows.map(squash);
      const shown = async () => {
        const all = squash(String((await evaluate(ALL_WORDS)) ?? ''));
        return wanted.filter((w) => !all.includes(w));
      };
      /**
       * Until the page has loaded and stopped asking for things. Some never stop (a map, a page that asks again every
       * second), so one that already shows what it should for `GRACE` ms is ready too.
       */
      const settled = async (ms: number, still: number, words: boolean) => {
        const until = Date.now() + ms;
        let since = 0;
        while (Date.now() < until) {
          const loaded = await evaluate('document.readyState === "complete" && document.fonts.status === "loaded" && location.href !== "about:blank"');
          if (loaded && !busy.size && Date.now() - last > still) return true;
          if (words && loaded && !(await shown()).length) {
            since ||= Date.now();
            if (Date.now() - since > GRACE) return true;
          } else since = 0;
          await new Promise((r) => setTimeout(r, 50));
        }
        return false;
      };

      try {
        await c.send('Runtime.enable', {}, tab);
        await c.send('Network.enable', {}, tab);
        await c.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, tab);
        await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, tab);
        const storage = (screen.storage ?? []).map((s) => [s.name, s.value]);
        await c.send('Page.addScriptToEvaluateOnNewDocument', { source: `${QUIET_SOCKETS};if(location.origin===${JSON.stringify(app.origin)}&&!sessionStorage.getItem('__illuminate')){sessionStorage.setItem('__illuminate','1');for(const[k,v]of ${JSON.stringify(storage)}){localStorage.setItem(k,v);sessionStorage.setItem(k,v)}}` }, tab);
        for (const ck of screen.cookies ?? []) await c.send('Network.setCookie', { name: ck.name, value: ck.value, url: app.origin }, tab);
        const nav = await c.send('Page.navigate', { url: app.origin + screen.go }, tab);
        if (typeof nav.errorText === 'string' && nav.errorText) result.problems.push(`${screen.go} couldn't be opened (${nav.errorText})`);
        // The first page of an app also waits for its dev server to build it.
        const steps = screen.steps ?? [];
        if (!(await settled(steps.length ? 20_000 : 45_000, 500, !steps.length)) && !steps.length) result.problems.push('the page never finished loading');
        for (const [i, step] of steps.entries()) {
          // Some things take their time on purpose (a progress bar), which `wait` is for.
          const until = Date.now() + (step.do === 'wait' ? 20_000 : 2_000);
          let wrong = String((await evaluate(doStep(step))) ?? '');
          while (wrong && Date.now() < until) {
            await new Promise((r) => setTimeout(r, 100));
            wrong = String((await evaluate(doStep(step))) ?? '');
          }
          if (wrong) {
            result.problems.push(`step "${step.do} ${step.on}": ${wrong}`);
            break;
          }
          await new Promise((r) => setTimeout(r, 120));
          await settled(15_000, 300, i === steps.length - 1);
        }
        // Anything fading in has time to arrive.
        await new Promise((r) => setTimeout(r, 350));
        const error = String((await evaluate(ERROR_SHOWN)) ?? '');
        await evaluate(HIDE_DEV);
        // What the box is about may be further down the page.
        if (!whole) for (const words of [screen.highlight, ...screen.shows]) if (words && (await evaluate(bringIntoView(words)))) break;
        await new Promise((r) => setTimeout(r, 80));
        const shot = await readTab(c, tab, whole);
        const at = new URL(String(await evaluate('location.href')));
        result.at = at.pathname + at.search;
        result.text = shot.text.slice(0, 600);
        const want = trimmed(new URL(screen.lands ?? screen.go, app.origin).pathname);
        if (trimmed(at.pathname) !== want) result.problems.push(`it ended up at ${at.pathname}, not ${want}`);
        if (status >= 500) result.problems.push(`the app's server answered with an error (${status})`);
        if (error) result.problems.push(`the app shows an error: ${error}`);
        const missed = await shown();
        const absent = screen.shows.filter((w) => missed.includes(squash(w)));
        if (absent.length) result.problems.push(`it doesn't show ${absent.map((s) => `"${s}"`).join(' or ')}`);
        const only = result.problems.length === (absent.length ? 1 : 0);
        if (only && absent.length && !missing.size) result.reworded = shot;
        if (only && absent.length && absent.length <= screen.shows.length / 2) result.nearly = shot;
        const said = [...new Set([...logged, ...warned.filter((w) => !/React Router Future Flag|externalized for browser/.test(w))])].slice(0, 4);
        if (result.problems.length && said.length) result.problems.push(`the page logged: ${said.join('; ')}`);
        if (result.problems.length && thrown.length) result.problems.push(`errors in the page: ${[...new Set(thrown)].slice(0, 3).join('; ')}`);
        if (!result.problems.length) result.shot = shot;
      } catch (err) {
        result.problems.push(err instanceof Error ? err.message : String(err));
      } finally {
        result.missing = [...missing];
        now = null;
        void c.send('Page.close', {}, tab).catch(() => {});
      }
      return result;
    },
  };
}
