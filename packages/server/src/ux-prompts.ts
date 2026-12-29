// What the agent is told for work asked for on a design map's page (ux.ts): draw the app as its flow of screens, answer
// what the person says there, and bring the flow up to date.
import type { CheckReport, CodeMap, MapNode } from '@illuminate/core';
import type { Flow, NewScreen } from './flow';
import { DRAWINGS_AFTER, drawingsSection, newScreensRules } from './drawing-prompts';
import type { DrawingSet, Sketch } from './drawings';
import { evidenceRepairPrompt } from './prompts';

/** For the map maker, beside the journey rules: this one is made of screens only, since that is what gets designed. */
export const UX_SECTION = [
  '## What this map is for',
  'The person works on the design of this app here: they see its screens in the order people go through them, click a screen to change what is on it, and drag, add or take out screens. So this journey is made of screens only. Where the journey rules below say otherwise, this wins:',
  '- Every box has `kind` `screen`: one for each thing a person looks at (a page, a dialog, a page in a state worth designing). No `action` or `choice` boxes. What the person does to get to the next screen is the words on the arrow, short ("taps Book", "picks a date").',
  '- Where the way splits, draw an arrow out of the screen to each next one, each named for what the person picks or what happens. The way most people go is the main path; each other way is a branch.',
  '- Include every screen on the way, up to about 10, and the few states that matter for the design (an error, nothing there yet) as branches. Leave out screens that aren\'t part of what they asked for.',
  '- Name a screen the way the person would say it ("Pick a time", "Your bookings"), never by its component or address. `explain.concept` says in one sentence what someone does there.',
  '- Each screen cites the component that draws it (the line that defines it, or a line of what it shows), and each arrow the line that takes the person there.',
  '- No absences, and leave `tour` empty: nothing here is walked through.',
  '- `title` names this part of the app in a few words, the way they would ("Signing up").',
  '- They may have asked for something the app doesn\'t have. If none of its screens are there yet, return `nodes` and `edges` empty: it is drawn as something new next. Don\'t put other screens in their place.',
  '- `asks`: true when what they typed is more than which part of the app to show: something to change, a problem, a question. Draw the app as it is all the same; their words come to you as the first message on the page, once its screens are drawn.',
];

export type PointedAt = { tag: string; text: string };
/** "the button “Book now”" */
export const pointedAt = (on: PointedAt): string => {
  const what: Record<string, string> = { a: 'link', button: 'button', input: 'field', textarea: 'field', select: 'field', img: 'picture', part: 'part of the screen that says', h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', label: 'label' };
  return `the ${what[on.tag] ?? 'text'} “${on.text}”`;
};

export type Picked = { id: string; name: string };
/** What a message on the page was about. */
export type About = { screen?: string; on?: PointedAt; /** The version of a screen that was on show. */ version?: string; /** The version of the flow that was. */ flow?: string; /** The place in the flow they said it at, in words. */ place?: string; /** The screens they had picked. */ picked?: readonly Picked[] };
const aboutText = (a: About): string => [a.version ? `your version "${a.version}"${a.screen ? ` of "${a.screen}"` : ''}` : a.screen ? `"${a.screen}"` : '', a.flow ? `${a.screen || a.version ? 'in ' : ''}the version of the flow "${a.flow}"` : '', a.place ? `the place ${a.place}` : '', a.picked ? a.picked.map((s) => `"${s.name}"`).join(' and ') : '', a.on ? pointedAt(a.on) : ''].filter(Boolean).join(', ');
/** Something said while the agent is at work, with what it was about. */
export const saidAbout = (said: string, a: About): string => (aboutText(a) ? `About ${aboutText(a)}: ${said}` : said);

export type Turn = About & { said: string; reply: string; changed: boolean; undone: boolean; versions: { name: string; screen?: string; flow?: boolean }[] };
const turnLines = (t: Turn): string[] => [
  `- They${aboutText(t) ? `, about ${aboutText(t)}` : ''}: "${t.said}"`,
  `  You: ${t.reply}${t.versions.length ? ` (You drew ${t.versions.map((v) => `"${v.name}"${v.flow ? ' of the flow' : v.screen ? ` of "${v.screen}"` : ''}`).join(', ')}.)` : ''}${t.undone ? ' (They undid the change you made to the code.)' : t.changed ? ' (You changed the code.)' : ''}`,
];

/** What they see while the agent works, and what therefore isn't needed. */
const WATCHING = 'They are looking at the app\'s own screens while you work: illuminate runs a private copy of the app with sample data and pictures each screen again as you save files. So don\'t start the app, take screenshots or run a browser, and don\'t commit.';
const DRAWN = 'They are looking at drawings of the screens, not at the app running. Don\'t start the app, take screenshots or run a browser, and don\'t commit.';

/** What goes back: the reply, and what came of it. */
const whatToReturn = (o: { edits: boolean; drawn: boolean; versions: boolean; /** Nothing has a look yet. */ look: boolean }): string[] => [
  '- `concept`: your reply, as Markdown in a narrow column beside the screens. They see the screens, not files, so say things in terms of what is on them. `[words](box:<a screen\'s id>)` links them to that screen, and `[words](box:<a screen\'s id> "<what is on it>")` to something on it: the words it has in the drawing, exactly, or a CSS selector into the drawing for what has none or is larger (an icon, a card). A link takes them there on the canvas and outlines it, and when your reply comes in the canvas moves to what it links.',
  ...(o.versions ? ['- `versions`: screens, or the flow, as they could be, up to 6, each with a `name` of a few words. For a screen, `screen` is the id of the screen it is a version of; leave it out for a screen the app doesn\'t have. Give `edits` to its drawing (`find` is text that is in it exactly once, `replace` what goes there; `all: true` to replace it everywhere), or a whole new `html`; `from`, another version\'s name, starts from that one instead; `css` is for what it needs besides the shared stylesheet; `light` when the phone\'s status bar has to be white. For the flow, give `flow` instead: `arrows`, every way there is in it as it should be (`from` and `to` are screens\' ids; `label` only where it is new or should say something else; `branch`, the name of the way it is on, when that isn\'t the main one), and `screens`, only those the app doesn\'t have: an `id` it keeps once built, `name`, `about`, `branch`, and its drawing as above (`from` can be a screen\'s id here). A screen that is new in another version goes by its id.' + (o.look ? ' `look` is how its screens look (below).' : '') + ' illuminate compares it with the flow as it is and shows what is new, moved or gone, so don\'t say so yourself.'] : []),
  ...(o.edits ? [] : ['- `edits` and `creates`: you can\'t edit files, so write a change to the code down here and illuminate makes it exactly so. In `edits`, `find` is text copied from the file that occurs exactly once in it and `replace` what goes in its place; `creates` are new files. Read each file before you change it.']),
  '- `flow`: true when, after your change to the code, the app has a screen more or less, or people get from one to another differently; or, if you built a version of the flow, its name. The flow is then drawn again.',
  '- `another`: only when they want to work on a different part of the app, or on something of its own that it doesn\'t have. `what`, in their words, starts a flow for it on a page of its own; `id` is for one they have already. It shows under your reply as a link, and this page stays as it is.',
  ...(o.drawn ? DRAWINGS_AFTER.map((l) => `- ${l}`) : []),
];

/** What the person said on the design page. How to answer it (words, a drawing, the change itself) is the agent's own call. */
export function chatPrompt(o: {
  map: CodeMap; flow: Flow; said: string; about: About;
  /** The screen that is open, and where it is in the running app. */
  screen: { id: string; name: string } | null; address: string | null;
  /** Versions of the flow, theirs and yours: what each changes, in words, and the whole of it. */
  flows: readonly { name: string; theirs: boolean; onShow: boolean; /** It has a look of its own. */ look?: boolean; lines: readonly string[]; to: Flow; add: readonly NewScreen[] }[];
  earlier: readonly Turn[]; edits: boolean;
  /** The drawings there are, and whether those are what they see (or the running app). */
  set: DrawingSet | null; drawn: boolean; mapId: string;
  /** Versions drawn earlier that this may be about. */
  versions: readonly { name: string; screen?: string; sketch: Sketch }[];
  /** Their other flows in this project. */
  others: readonly { id: string; title: string }[];
  /** What is changed can be undone on the page: the project is a git repo with a commit. */
  undo: boolean;
  /** The page has no title but what they typed. */
  untitled: boolean;
}): string {
  const open = o.screen;
  // Not in the app yet: everything there is to see here is a version of it.
  const empty = !o.map.nodes.length;
  const draws = !!o.set || empty;
  const look = empty && (!o.set || o.flows.some((v) => v.look));
  return [
    'The person is on illuminate\'s design page for this app: its screens on a canvas, and beside them this conversation with you. Reply the way you would in their terminal: same voice, same judgement.',
    '',
    `They said: "${o.said}"`,
    ...(open ? [`- They have the screen "${open.name}" (\`${open.id}\`) open${o.address ? `, at ${o.address} in the app` : ''}.`] : o.about.version ? [] : empty && !o.flows.length ? ['- The canvas is empty.'] : ['- They are looking at the whole flow.']),
    ...(o.about.version ? [`- On show is your version "${o.about.version}".`] : []),
    ...o.flows.filter((v) => v.onShow).map((v) => `- On show is ${v.theirs ? 'their own' : 'your'} version of the flow, "${v.name}".`),
    ...(o.about.place ? [`- They said it at a place on the canvas: ${o.about.place}.`] : []),
    ...(o.about.picked ? [`- They picked ${o.about.picked.length === 1 ? 'a screen' : `${o.about.picked.length} screens`} on the canvas: ${o.about.picked.map((s) => `"${s.name}" (\`${s.id}\`)`).join(', ')}.`] : []),
    ...(o.about.on ? [`- They clicked ${pointedAt(o.about.on)}.`] : []),
    '',
    ...(o.earlier.length ? ['## The conversation so far on this page (oldest first)', ...o.earlier.flatMap(turnLines), ''] : []),
    '## The app\'s screens',
    ...(empty ? [`This page is about something the app doesn't have yet ("${o.map.question}"), or there is no app here yet, so there are none. What you draw as a version of the flow is what they see. They think best with something in front of them, so a first version early on, for them to push against, does more than a list of questions. To have it there soon, draw the flow with only \`about\` on its screens, then again under the same \`name\` with their drawings, a few at a time: a screen you leave out \`html\` for keeps the one it has.`] : screensOf(o.map)),
    ...arrowsOf(o.flow),
    '',
    ...flowSection(o.flows),
    ...(o.set ? [...drawingsSection(o.set, new Map(o.map.nodes.map((n) => [n.id, n.name])), open ? [open.id] : (o.about.picked ?? []).map((s) => s.id)), `The other screens' drawings are in \`.illuminate/drawings/${o.mapId}.json\`.`, ''] : []),
    ...(empty ? [...newScreensRules(look), ''] : []),
    ...o.versions.flatMap((v) => [`Your version "${v.name}"${v.screen ? ` of \`${v.screen}\`` : ''}:`, '```html', v.sketch.html, '```', ...(v.sketch.css ? ['```css', v.sketch.css, '```'] : []), '']),
    '## What you have here',
    o.edits ? o.undo ? '- The code, to read and to change, as in any conversation. What you change shows on the page with an Undo.' : '- The code, to read and to change, as in any conversation. What you change shows on the page.' : '- The code, to read, and to change through what you return. What is changed shows on the page with an Undo.',
    ...(o.undo ? [] : ['- No Undo yet, though: this folder isn\'t a git repo with a commit. Say so before you change code here, and offer to set one up.']),
    ...(draws ? [`- The canvas, to draw on. A version of a screen takes the screen's place there under its name, one of the flow the flow's, and with several they flip between them and pick. They change the flow there themselves too, which makes a version of their own.${o.edits ? ' `illuminate_draw` shows one straight away, while you go on (they see it before its code is written, or while you ask them something); in what you return, it comes with your reply.' : ''} Drawing changes nothing in the code.`] : []),
    `- ${o.drawn ? DRAWN : WATCHING}`,
    '',
    '## What to return',
    ...whatToReturn({ edits: o.edits, drawn: o.drawn, versions: draws, look }),
    ...(o.untitled ? ['- `title`: what this page is about, in a few words ("Signing up"), for its heading and their list of flows.'] : []),
    ...(o.others.length ? ['', '## Their other flows (for `another`)', ...o.others.map((f) => `- \`${f.id}\` "${f.title}"`)] : []),
  ].join('\n');
}

/** Versions that couldn't be shown, sent back once. */
export const versionsAgainPrompt = (problems: readonly string[]): string => ['illuminate couldn\'t show some of the versions you drew:', ...problems.map((p) => `- ${p}`), '', 'Return your reply again (`concept`), with only those in `versions`, put right. Everything else you returned has arrived.'].join('\n');

const screensOf = (map: CodeMap) => map.nodes.map((n) => `- \`${n.id}\` "${n.name}"${n.branch ? ` (on the way "${n.branch}")` : ''}: ${n.explain?.concept ?? ''} [${n.evidence.map((e) => `${e.file}:${e.line}`).join(', ')}]`);
const arrowsOf = (flow: Flow) => {
  const name = (id: string) => flow.screens.find((s) => s.id === id)?.name ?? id;
  return flow.arrows.map((a) => `- "${name(a.from)}" (\`${a.from}\`) → "${name(a.to)}" (\`${a.to}\`): ${a.label}`);
};

/** Versions of the flow, as the agent needs them to talk about one, draw another from it or build it. */
function flowSection(flows: Parameters<typeof chatPrompt>[0]['flows']): string[] {
  if (!flows.length) return [];
  return [
    '## Versions of the flow (on the canvas, not in the code)',
    ...flows.flatMap((v) => [
      `"${v.name}", which ${v.theirs ? 'they made on the canvas' : 'you drew'}${v.onShow ? ', on show now' : ''}:`,
      ...v.lines.map((l) => `- ${l}`),
      'All of it:',
      ...arrowsOf(v.to),
      ...v.add.flatMap((s) => [
        `The new screen "${s.name}" (id \`${s.id}\`): ${s.about || 'nothing more was said about it.'}`,
        ...(s.drawing ? ['```html', s.drawing.html, '```', ...(s.drawing.css ? ['```css', s.drawing.css, '```'] : [])] : []),
      ]),
      '',
    ]),
    'Built, a new screen is a real one of this app, made the way its others are, and looks like its drawing. Whatever counted on the order before still has to work: what a screen needs from an earlier one, checks that send people back, links and back buttons, "step 2 of 4".',
    '',
  ];
}

/** After a change to the code: the flow's boxes and arrows brought up to it. It always shows the app as it is now. */
export function redrawPrompt(o: { map: CodeMap; report: CheckReport; written: readonly string[]; /** The version of the flow that was built: what it changed, and its new screens. */ built: { lines: readonly string[]; add: readonly NewScreen[] } | null; /** The agent said the screens, or the ways between them, are others now. */ moved?: boolean; /** Boxes and arrows whose words name what was just changed. */ quoted?: readonly string[] }): string {
  const off = o.report.summary.unconfirmed > 0;
  return [
    'Now bring the flow on the design page up to the code as it is.',
    '',
    `Files written: ${o.written.join(', ') || 'none found'}.`,
    ...(o.built ? ['', 'What the version you built changes (you know what you built):', ...o.built.lines.map((l) => `- ${l}`), ...(o.built.add.length ? [`A new screen keeps the id it has there: ${o.built.add.map((s) => `"${s.name}" is \`${s.id}\``).join(', ')}.`] : [])] : []),
    ...(o.moved ? ['', 'You said the app now has other screens or other ways between them: draw those in. A new screen you have already named in what you returned keeps that id.'] : []),
    ...(off ? ['', 'A program re-read the code and can\'t find what these cite any more:', ...evidenceRepairPrompt(o.report).split('\n').filter((l) => l.startsWith('- '))] : []),
    ...(o.quoted?.length ? ['', `These name something on a screen that was just changed, so their words may be out of date: ${o.quoted.map((id) => `\`${id}\``).join(', ')}.`] : []),
    '',
    '## The flow as it is drawn now (JSON)',
    JSON.stringify({ areas: o.map.areas, nodes: o.map.nodes.map(({ screen: _, ...n }) => n), edges: o.map.edges }),
    '',
    '## How',
    '- It shows the app as it is now, nothing else: no `proposed`, no `removed`, no `since`. A screen that is gone goes in `remove`, and so do its arrows.',
    '- Every box is a `screen` someone looks at and cites the component that draws it (`file`, `line`, the exact `text` on that line). Every arrow cites the line that takes the person there, and its label is what they do ("taps Book").',
    '- The way most people go has no `branch`; each other way carries its branch\'s name, on its boxes and arrows.',
    '- Leave `screen` off: illuminate shows the screens itself.',
    '',
    'Return only the changes, not the whole flow: each new or changed box and arrow complete, with the same id, and the ids to drop in `remove`. Everything you leave out stays as it is. If nothing in it changed, return empty lists.',
  ].join('\n');
}
