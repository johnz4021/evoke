// A small booking app (fixtures/booking-app: Vite and React) and a stand-in for Claude that really changes its files,
// for the design page's tests and its preview. It understands "make this say …"; the flow's changes it builds for real,
// because the app keeps its steps in one list (src/flow.js).
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Agent, AgentRequest } from '../src/agent';
import { APP_PLAN_SCHEMA, DESIGN_FIX_SCHEMA, DESIGN_MAP_SCHEMA, DESIGN_REPORT_SCHEMA, DRAWINGS_SCHEMA, MAP_PATCH_SCHEMA } from '../src/schemas';

const FIXTURE = fileURLToPath(new URL('./fixtures/booking-app', import.meta.url));

/** The installed packages the app needs to run for real, with everything they need. */
function installPackages(root: string) {
  const from = join(dirname(createRequire(import.meta.url).resolve('react/package.json')), '..');
  const todo = ['vite', 'react', 'react-dom'];
  const done = new Set<string>();
  for (let name = todo.pop(); name; name = todo.pop()) {
    if (done.has(name) || !existsSync(join(from, name))) continue;
    done.add(name);
    const pkg = JSON.parse(readFileSync(join(from, name, 'package.json'), 'utf8')) as { dependencies?: object; optionalDependencies?: object };
    todo.push(...Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies }));
    mkdirSync(dirname(join(root, 'node_modules', name)), { recursive: true });
    cpSync(join(from, name), join(root, 'node_modules', name), { recursive: true });
  }
}

/** A copy of the app, committed, so what changes can be undone. `run`: with its packages, so it can be run. */
export function copyBooking(run = false): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'illuminate-booking-')));
  cpSync(FIXTURE, root, { recursive: true });
  writeFileSync(join(root, '.gitignore'), 'node_modules/\n');
  if (run) installPackages(root);
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=preview', '-c', 'user.email=preview@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, stdio: 'ignore' });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'the booking app');
  return root;
}
export const removeBooking = (root: string) => rmSync(root, { recursive: true, force: true });

const NAMES: Record<string, [string, string, string]> = {
  services: ['Choose a service', 'They look through the services and what each costs.', 'What would you like'],
  time: ['Pick a time', 'They see the free times on a day and pick one.', '<h1>Pick a time'],
  details: ['Your details', 'They leave a name and a phone number.', '<h1>Your details'],
  booked: ['Booked', 'They see what they booked and when.', '<h1>'],
};

/** The app's flow as its code has it now, as Claude would draw it. */
export function bookingMap(root: string, question = 'booking a class') {
  const read = (f: string) => readFileSync(join(root, f), 'utf8');
  const cite = (file: string, text: string) => {
    const lines = read(file).split('\n');
    const i = Math.max(0, lines.findIndex((l) => l.includes(text)));
    return { file, line: i + 1, text: lines[i]!.trim() };
  };
  const steps = [...read('src/flow.js').matchAll(/^ {2}'([\w-]+)',$/gm)].map((m) => m[1]!);
  const file = (s: string) => `src/screens/${s}.jsx`;
  const node = (s: string) => {
    const known = NAMES[s];
    const title = /<h1>(.*?)<\/h1>/.exec(read(file(s)))?.[1] ?? s;
    return { id: s, area: 'booking', kind: 'screen', name: known?.[0] ?? title, explain: { concept: known?.[1] ?? `They see ${title}.` }, evidence: [cite(file(s), known && read(file(s)).includes(known[2]) ? known[2] : '<h1>')] };
  };
  return {
    version: 1, question, view: 'journey', areas: [{ id: 'booking', label: 'Booking' }], absences: [], tour: [],
    nodes: [...steps.map(node), ...(steps.includes('time') ? [{ id: 'full', area: 'booking', kind: 'screen', name: 'Fully booked', branch: 'No times left', explain: { concept: 'They hear there is nothing free and can ask to be told.' }, evidence: [cite(file('time'), 'function NoTimes')] }] : [])],
    edges: [
      ...steps.slice(0, -1).map((s, i) => ({ id: `${s}-${steps[i + 1]}`, from: s, to: steps[i + 1]!, kind: 'then', label: s === 'time' ? 'picks a time' : `taps ${/>([^<>{}]+)<\/button>/.exec(read(file(s)))?.[1] ?? 'the way on'}`, evidence: [cite(file(s), `next('${s}')`)] })),
      ...(steps.indexOf('time') > 0 ? [{ id: 'to-full', from: steps[steps.indexOf('time') - 1]!, to: 'full', kind: 'then', label: 'nothing is free', branch: 'No times left', evidence: [cite(file('time'), '!day.times.length')] }] : []),
    ],
  };
}

export const BOOKING_PLAN = {
  replies: [
    { call: 'GET /api/services', json: [{ id: 1, name: 'Wheel throwing, first time', minutes: 90, price: 65 }, { id: 2, name: 'Glazing evening', minutes: 120, price: 48 }, { id: 3, name: 'Open studio', minutes: 180, price: 30 }] },
    { call: 'GET /api/times', json: { name: 'Saturday, March 14', times: ['9:00', '10:30', '12:00', '14:00', '15:30', '17:00'] } },
    { call: 'GET /api/booking', json: { service: 'Wheel throwing, first time', when: 'Saturday at 10:30' } },
  ],
  screens: [
    { box: 'services', go: '/services', shows: ['What would you like to book?'] },
    { box: 'time', go: '/time', shows: ['Pick a time'] },
    { box: 'details', go: '/details', shows: ['Your details'] },
    { box: 'booked', go: '/booked', shows: ['You’re booked'] },
    { box: 'full', go: '/time', shows: ['Fully booked'], replies: [{ call: 'GET /api/times', json: { name: 'Saturday, March 14', times: [] } }] },
  ],
};

const SAMPLE = {
  services: BOOKING_PLAN.replies[0]!.json as { name: string; minutes: number; price: number }[],
  times: (BOOKING_PLAN.replies[1]!.json as { times: string[] }).times,
};
const BAR = '<header class="bar"><span class="logo">Fern Street Studio</span><nav><a>Book</a><a>Hours</a></nav></header>';
/** The app's stylesheet, with its tags as they are drawn: the drawing's reset takes the browser's own look away. */
const look = (root: string) => ({
  frame: 'browser' as const,
  css: `.page { font: 17px/1.5 Georgia, serif; color: #2c2a26; background: #faf6ef; }\n${readFileSync(join(root, 'src/app.css'), 'utf8').split('\n').slice(1).join('\n')}\nbutton { text-align: center; }`,
});
/** One of the app's screens as Claude would draw it: its own markup, with sample data where the app fills it in. */
export function bookingDrawing(root: string, id: string) {
  const file = `src/screens/${id === 'full' ? 'time' : id}.jsx`;
  const code = readFileSync(join(root, file), 'utf8');
  const markup = [...code.matchAll(/return \(\n\s*<>\n([\s\S]*?)\n\s*<\/>/g)].map((m) => m[1]!)[id === 'full' ? 1 : 0] ?? '';
  const some = (v: unknown) => `<span data-sample>${String(v)}</span>`;
  const inner = markup
    .replace(/\{services\.map\([\s\S]*?\n\s*\)\)\}/, SAMPLE.services.map((s) => `<li><div><h2 data-sample>${s.name}</h2><p>${some(s.minutes)} minutes · ${some(`$${s.price}`)}</p></div><button>Book</button></li>`).join('\n'))
    .replace(/\{day\.times\.map\(.*\)\}/, SAMPLE.times.map((t) => `<button class="time" data-sample>${t}</button>`).join(''))
    .replace('{day.name}', some('Saturday, March 14')).replace('{booking.service}', some('Wheel throwing, first time')).replace('{booking.when}', some('Saturday at 10:30'))
    .replace(' onSubmit={(e) => { e.preventDefault(); next(\'details\'); }}', '').replace(/ onClick=\{[^{}]*\}/g, '')
    .replaceAll('placeholder="', 'data-sample placeholder="').replaceAll('className', 'class');
  return { screen: id, files: [file, 'src/main.jsx', 'src/app.css'], html: `<div class="page">${BAR}<main>\n${inner}\n</main></div>` };
}

const sources = (root: string) => readdirSync(join(root, 'src/screens')).map((f) => `src/screens/${f}`);

/** Makes "make this say …" happen: the words clicked on, wherever a screen has them. */
function wanted(prompt: string) {
  const words = /They clicked the \w+ “(.+)”/.exec(prompt)?.[1];
  const to = /\bsays?\s+["“']?(.+?)["”']?[.!]?"$/m.exec(/They said: (.*)/.exec(prompt)?.[1] ?? '')?.[1];
  return { words, to };
}
function reword(root: string, prompt: string): { files: string[]; say: string } {
  const { words, to } = wanted(prompt);
  if (!words || !to) return { files: [], say: 'The stand-in for Claude only knows “make this say …” about something you clicked on, “show me options” on a screen, “make it shorter” about the flow, and questions.' };
  return change(root, words, to);
}
function change(root: string, words: string, to: string): { files: string[]; say: string } {
  const files = sources(root).filter((f) => readFileSync(join(root, f), 'utf8').includes(`>${words}<`));
  for (const f of files) writeFileSync(join(root, f), readFileSync(join(root, f), 'utf8').replaceAll(`>${words}<`, `>${to}<`));
  return files.length ? { files, say: `It now says **${to}** instead of “${words}”.` } : { files, say: `“${words}” comes from the sample data, so there was nothing in the code to change.` };
}

/** The version of the flow on show, as the prompt gives it. */
const onShow = (prompt: string) => /^"(.+?)", which .*, on show now:\n([\s\S]*?)\n\n/m.exec(prompt);
/** Builds a version of the flow: its screens in the order it has them, new ones written, gone ones deleted. */
function build(root: string, version: string) {
  const flow = /^(\s*')[\s\S]*?(?=^];)/m;
  const list = [...readFileSync(join(root, 'src/flow.js'), 'utf8').matchAll(/^ {2}'([\w-]+)',$/gm)].map((m) => m[1]!);
  const added = [...version.matchAll(/^The new screen "(.+?)" \(id `([\w-]+)`\): (.*)$/gm)].map((m) => ({ name: m[1]!, id: m[2]!, about: m[3]! }));
  const arrows = [...version.matchAll(/^- ".+?" \(`([\w-]+)`\) → ".+?" \(`([\w-]+)`\): /gm)].map((m) => [m[1]!, m[2]!] as const).filter(([, to]) => to !== 'full');
  const steps = [arrows.map(([from]) => from).find((id) => !arrows.some(([, to]) => to === id))!];
  for (let to = arrows.find(([from]) => from === steps[0])?.[1]; to && !steps.includes(to); to = arrows.find(([from]) => from === to)?.[1]) steps.push(to);
  const main = join(root, 'src/main.jsx');
  for (const a of added) {
    const fn = `S${a.id.replace(/\W/g, '')}`;
    writeFileSync(join(root, `src/screens/${a.id}.jsx`), `import { next } from '../flow.js';\n\nexport function ${fn}() {\n  return (\n    <>\n      <h1>${a.name}</h1>\n      <p className="lede">${a.about.replace(/[{}<>]/g, '')}</p>\n      <button onClick={() => next('${a.id}')}>Continue</button>\n    </>\n  );\n}\n`);
    writeFileSync(main, readFileSync(main, 'utf8').replace("import { Booked }", `import { ${fn} } from './screens/${a.id}.jsx';\nimport { Booked }`).replace('const SCREENS = {', `const SCREENS = {\n  '${a.id}': ${fn},`));
  }
  for (const gone of list.filter((s) => !steps.includes(s))) {
    rmSync(join(root, `src/screens/${gone}.jsx`), { force: true });
    writeFileSync(main, readFileSync(main, 'utf8').split('\n').filter((l) => !l.includes(`screens/${gone}.jsx`) && !l.startsWith(`  ${gone}:`)).join('\n').replaceAll('?? Services', steps.includes('services') ? '?? Services' : '?? Object.values(SCREENS)[0]'));
  }
  const file = join(root, 'src/flow.js');
  writeFileSync(file, readFileSync(file, 'utf8').replace(flow, steps.map((s) => `  '${s}',\n`).join('')));
}

// Something the app doesn't have, or an app that doesn't exist yet: inviting a friend.
const NEW: { id: string; name: string; about: string; button: string }[] = [
  { id: 'invite', name: 'Invite a friend', about: 'What both of them get, and a way to share the link.', button: 'Share your link' },
  { id: 'shared', name: 'Link sent', about: 'Who it went to, and what happens next.', button: 'Done' },
];
const newArrows = NEW.slice(1).map((s, i) => ({ from: NEW[i]!.id, to: s.id, label: `taps ${NEW[i]!.button}` }));
const newScreen = (s: (typeof NEW)[number], full: boolean) => ({ id: s.id, name: s.name, about: s.about, ...(full ? { html: `<div class="page"><main><h1>${s.name}</h1><p class="lede">${s.about}</p><button>${s.button}</button></main></div>` } : {}) });
const newLook = (paper: string, ink: string) => ({ frame: 'phone' as const, css: `.page{min-height:100%;padding:90px 28px 60px;background:${paper};color:${ink};font:17px/1.5 system-ui,sans-serif}main{display:grid;gap:16px}h1{font-size:32px;line-height:1.1;font-weight:700}button{padding:16px;border-radius:14px;background:${ink};color:${paper};text-align:center;font-weight:600}` });
const fileOf = (id: string) => `src/screens/${id}.jsx`;
function buildNew(root: string) {
  mkdirSync(join(root, 'src/screens'), { recursive: true });
  for (const s of NEW) writeFileSync(join(root, fileOf(s.id)), `export function ${s.id}({ next }) {\n  return (\n    <>\n      <h1>${s.name}</h1>\n      <p className="lede">${s.about}</p>\n      <button onClick={() => next('${s.id}')}>${s.button}</button>\n    </>\n  );\n}\n`);
}
function newMap(root: string) {
  const cite = (id: string, text: string) => { const lines = readFileSync(join(root, fileOf(id)), 'utf8').split('\n'); const i = lines.findIndex((l) => l.includes(text)); return { file: fileOf(id), line: i + 1, text: lines[i]!.trim() }; };
  return {
    nodes: NEW.map((s) => ({ id: s.id, area: 'app', kind: 'screen', name: s.name, explain: { concept: s.about }, evidence: [cite(s.id, '<h1>')] })),
    edges: newArrows.map((a) => ({ id: `${a.from}-${a.to}`, ...a, kind: 'then', evidence: [cite(a.from, '<button')] })),
  };
}

/** `pause`: how long each thing takes, for the preview. */
export function bookingAgent(root: string, o: { pause?: number; asked?: AgentRequest[] } = {}): Agent {
  const wait = (n = 1) => new Promise((r) => setTimeout(r, (o.pause ?? 0) * n));
  const planned = new Map<string, { name: string }>();
  return async (req) => {
    o.asked?.push(req);
    const done = (output: unknown) => ({ output, sessionId: 'booking', cost: 0 });
    const say = async (text: string) => { req.onProgress?.({ kind: 'read', text }); await wait(); };
    if (req.schema === DESIGN_MAP_SCHEMA) {
      await say('Reading src/main.jsx');
      await say('Reading src/flow.js');
      const question = /## The question\n(.*)/.exec(req.prompt)?.[1] ?? '';
      if (/\binvit|\bfriends?\b/i.test(question)) return done({ ...bookingMap(root, question), nodes: [], edges: [], title: 'Inviting a friend' });
      return done({ ...bookingMap(root, question || undefined), title: 'Booking a class', ...(/\b(shorter|fewer|should)\b/.test(question) ? { asks: true } : {}) });
    }
    if (req.schema === APP_PLAN_SCHEMA) {
      await wait();
      const fresh = [...planned].filter(([id]) => req.prompt.includes(`\`${id}\``) && existsSync(join(root, `src/screens/${id}.jsx`)));
      if (fresh.length) return done({ screens: fresh.map(([id, s]) => ({ box: id, go: `/${id}`, shows: [s.name] })) });
      const wanted = BOOKING_PLAN.screens.filter((s) => req.prompt.includes(`\`${s.box}\``));
      return done({ ...BOOKING_PLAN, screens: wanted });
    }
    if (req.schema === DRAWINGS_SCHEMA) {
      await wait(2);
      const one = /`screen`: `([\w-]+)`/.exec(req.prompt)?.[1] ?? '';
      if (req.prompt.includes('It isn\'t built')) {
        const name = /design page: "(.+?)"\./.exec(req.prompt)![1]!;
        const about = /What they said about it: "(.+?)" It isn't/.exec(req.prompt)?.[1];
        return done({ screens: [{ screen: one, html: `<div class="page">${BAR}<main><h1>${name}</h1>${about ? `<p class="lede">${about}</p>` : ''}<button>Continue</button></main></div>` }] });
      }
      const ids = [...req.prompt.matchAll(/^- `([\w-]+)` "/gm)].map((m) => m[1]!);
      return done({ ...(req.prompt.includes('`look`, once') && !req.prompt.includes('The look there is already') ? { look: look(root) } : {}), screens: ids.map((id) => bookingDrawing(root, id)) });
    }
    if (req.schema === DESIGN_REPORT_SCHEMA || req.schema === DESIGN_FIX_SCHEMA) {
      await say('Reading src/screens');
      const said = /^They said: "(.*)"$/m.exec(req.prompt)?.[1] ?? '';
      const version = onShow(req.prompt);
      const part = /^work on (.+)$/i.exec(said)?.[1];
      if (part) return done({ concept: 'That is a flow of its own, so I opened one for it.', another: { what: part } });
      if (req.prompt.includes('- The canvas is empty.')) {
        // The flow first, then its screens; with no look to go by, two of them to choose from.
        const looks = req.prompt.includes('- `look`, on a version') ? { Calm: newLook('#f4f1ea', '#23403a'), Loud: newLook('#ffd84d', '#1c1a17') } : { 'First idea': undefined };
        const versions = (full: boolean) => Object.entries(looks).map(([name, own]) => ({ name, flow: { ...(own ? { look: own } : {}), arrows: newArrows, screens: NEW.map((s) => newScreen(s, full)) } }));
        req.draw?.(versions(false));
        await wait(3);
        return done({ concept: 'Here is a first version: [they get a link](box:invite) to share, and [see who it went to](box:shared). What should the friend get?', title: 'Inviting a friend', versions: versions(true) });
      }
      if (version && said.startsWith('Go with') && version[2]!.includes('`invite`')) {
        buildNew(root);
        await wait(2);
        return done({ concept: 'It is built the way you see it.', flow: version[1] });
      }
      if (version && said.startsWith('Go with')) {
        for (const m of version[2]!.matchAll(/^The new screen "(.+?)" \(id `([\w-]+)`\)/gm)) planned.set(m[2]!, { name: m[1]! });
        build(root, version[2]!);
        await wait(2);
        return done({ concept: `The app now goes the way “${version[1]}” does.`, flow: version[1] });
      }
      const picked = [...(/^- They picked \d+ screens on the canvas: (.*)\.$/m.exec(req.prompt)?.[1] ?? '').matchAll(/"(.+?)" \(`([\w-]+)`\)/g)].map((m) => ({ name: m[1]!, id: m[2]! }));
      if (picked.length && !said.endsWith('?')) {
        await wait(2);
        // The screens they picked, made one.
        const all = version?.[2] ?? /## The app's screens\n([\s\S]*?)\n\n/.exec(req.prompt)![1]!;
        const into = (id: string) => (picked.some((s) => s.id === id) ? 'joined' : id);
        const ways = [...all.matchAll(/^- ".+?" \(`([\w-]+)`\) → ".+?" \(`([\w-]+)`\): (.*)$/gm)].map((m) => ({ from: into(m[1]!), to: into(m[2]!), label: m[3]! }));
        const names = picked.map((s) => s.name);
        return done({
          concept: `Here they are as one screen: ${names.join(', ')}.`,
          versions: [{ name: said.slice(0, 40), flow: { arrows: ways.filter((w, i) => w.from !== w.to && ways.findIndex((x) => x.from === w.from && x.to === w.to) === i), screens: [{ id: 'joined', name: names.join(' and '), about: 'What was on each of them, together.', html: `<div class="page">${BAR}<main>${names.map((n) => `<h1>${n}</h1>`).join('')}<button>Continue</button></main></div>` }] } }],
        });
      }
      const place = /^- They said it at a place on the canvas: (.*)\.$/m.exec(req.prompt)?.[1];
      if (place && !said.endsWith('?')) {
        await wait(2);
        // A screen for it there, in the version on show or the flow as it is.
        const ways = [...(version?.[2] ?? /## The app's screens\n([\s\S]*?)\n\n/.exec(req.prompt)![1]!).matchAll(/^- "(.+?)" \(`([\w-]+)`\) → "(.+?)" \(`([\w-]+)`\): (.*)$/gm)].map((m) => ({ names: [m[1], m[3]], from: m[2]!, to: m[4]!, label: m[5]! }));
        const [first, second] = [...place.matchAll(/“(.+?)”/g)].map((m) => m[1]!);
        const idOf = (name: string | undefined) => ways.flatMap((w) => (w.names[0] === name ? [w.from] : w.names[1] === name ? [w.to] : []))[0];
        const [after, before] = place.startsWith('before') ? [undefined, idOf(first)] : [idOf(first), idOf(second)];
        const id = said.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30);
        const arrows = [...ways.filter((w) => !(w.from === after && w.to === before)).map(({ from, to, label }) => ({ from, to, label })), ...(after ? [{ from: after, to: id }] : []), ...(before ? [{ from: id, to: before }] : [])];
        const known = version ? [...version[2]!.matchAll(/^The new screen "(.+?)" \(id `([\w-]+)`\)/gm)].map((m) => ({ id: m[2]!, name: m[1]! })) : [];
        return done({
          concept: `Here it is with a screen for that, ${place}.`,
          versions: [{ name: said.slice(0, 40), flow: { arrows, screens: [...known, { id, name: said, about: said, html: `<div class="page">${BAR}<main><h1>${said}</h1><button>Continue</button></main></div>` }] } }],
        });
      }
      if (/\b(shorter|fewer|steps)\b/.test(said)) {
        await wait(2);
        return done({
          concept: 'Two ways to make it shorter: **One page** asks for the time and their details together, **Details later** lets them book first.',
          versions: [
            { name: 'One page', flow: { arrows: [{ from: 'services', to: 'when-and-who' }, { from: 'when-and-who', to: 'booked', label: 'taps Finish booking' }], screens: [{ id: 'when-and-who', name: 'When, and who', about: 'The free times, with a name and a phone number under them.', from: 'time', edits: [{ find: '>Pick a time<', replace: '>When, and who<' }] }] } },
            { name: 'Details later', flow: { arrows: [{ from: 'services', to: 'time' }, { from: 'services', to: 'full' }, { from: 'time', to: 'booked', label: 'picks a time' }, { from: 'booked', to: 'details', label: 'taps Add your details' }] } },
          ],
        });
      }
      const { words, to } = wanted(req.prompt);
      const screen = /They have the screen ".+?" \(`([\w-]+)`\)/.exec(req.prompt)?.[1];
      const h1 = screen && /<h1>([^<{]+)<\/h1>/.exec(readFileSync(join(root, `src/screens/${screen}.jsx`), 'utf8'))?.[1];
      const versions = h1 ? { Warmer: `Nearly there: ${h1.toLowerCase()}`, Bolder: `${h1}!` } : null;
      const draws = (from: string, into: string) => ({ screen, edits: [{ find: `>${from}<`, replace: `>${into}<`, all: true }] });
      const inDrawing = (w: string) => req.prompt.includes('## How the screens are drawn') && req.prompt.includes(`>${w}<`);
      if (versions && /\b(options|versions|feels?)\b/.test(said)) {
        await wait(2);
        return done({ concept: 'Two ways to go: **Warmer** talks to them, **Bolder** is louder. I\'d go with Warmer.', versions: Object.entries(versions).map(([name, w]) => ({ name, ...draws(h1!, w) })) });
      }
      const chosen = versions && Object.entries(versions).find(([name]) => said.includes(`“${name}”`));
      if (chosen) {
        const { say } = change(root, h1!, chosen[1]);
        await wait(2);
        return done({ concept: say, drawings: { screens: [{ screen, from: chosen[0] }] } });
      }
      if (said.endsWith('?')) return done({ concept: /\bflow\b/.test(said) ? 'It reads well: [Pick a time](box:time) leads to [their details](box:details), and [the button](box:details "Finish booking") says what happens.' : 'It asks for only what the studio needs to reach them: [the phone number](box:details "555 0100") is for changes. [Pick a time](box:time) comes just before it.' });
      if (words && to && screen && inDrawing(words)) req.draw?.([{ name: to.slice(0, 40), ...draws(words, to) }]);
      await wait(3);
      const { files, say: concept } = reword(root, req.prompt);
      await wait(2);
      return done({ concept, ...(files.length && words && to && screen && inDrawing(words) ? { drawings: { screens: [draws(words, to)] } } : {}) });
    }
    if (req.schema === MAP_PATCH_SCHEMA) {
      await wait();
      if (existsSync(join(root, fileOf('invite')))) return done(newMap(root));
      const now = bookingMap(root);
      const was = JSON.parse(/## The flow as it is drawn now \(JSON\)\n(.*)/.exec(req.prompt)?.[1] ?? '{"nodes":[],"edges":[]}') as { nodes: { id: string }[]; edges: { id: string }[] };
      const ids = new Set([...now.nodes, ...now.edges].map((x) => x.id));
      return done({ nodes: now.nodes, edges: now.edges, remove: [...was.nodes, ...was.edges].map((x) => x.id).filter((id) => !ids.has(id)) });
    }
    throw new Error('The stand-in doesn\'t know this request.');
  };
}
