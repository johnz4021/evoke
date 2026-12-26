// What the agent is told for work asked for on a design map's page (ux.ts): draw the app as its flow of screens, answer
// what the person says there, say what a planned change to the flow would break, build it, and bring the flow up to date.
import type { CheckReport, CodeMap, MapNode } from '@illuminate/core';
import { planLines, type Flow, type FlowStep } from './flow';
import { DRAWINGS_AFTER, drawingsSection } from './drawing-prompts';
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
];

export type PointedAt = { tag: string; text: string };
/** "the button “Book now”" */
export const pointedAt = (on: PointedAt): string => {
  const what: Record<string, string> = { a: 'link', button: 'button', input: 'field', textarea: 'field', select: 'field', img: 'picture', part: 'part of the screen that says', h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', label: 'label' };
  return `the ${what[on.tag] ?? 'text'} “${on.text}”`;
};

/** What a message on the page was about. */
export type About = { screen?: string; on?: PointedAt; /** The version of a screen that was on show. */ version?: string };
const aboutText = (a: About): string => [a.version ? `your version "${a.version}"${a.screen ? ` of "${a.screen}"` : ''}` : a.screen ? `"${a.screen}"` : '', a.on ? pointedAt(a.on) : ''].filter(Boolean).join(', ');
/** Something said while the agent is at work, with what it was about. */
export const saidAbout = (said: string, a: About): string => (aboutText(a) ? `About ${aboutText(a)}: ${said}` : said);

export type Turn = About & { said: string; reply: string; changed: boolean; undone: boolean; versions: { name: string; screen?: string }[] };
const turnLines = (t: Turn): string[] => [
  `- They${aboutText(t) ? `, about ${aboutText(t)}` : ''}: "${t.said}"`,
  `  You: ${t.reply}${t.versions.length ? ` (You drew ${t.versions.map((v) => `"${v.name}"${v.screen ? ` of "${v.screen}"` : ''}`).join(', ')}.)` : ''}${t.undone ? ' (They undid the change you made to the code.)' : t.changed ? ' (You changed the code.)' : ''}`,
];

/** What they see while the agent works, and what therefore isn't needed. */
const WATCHING = 'They are looking at the app\'s own screens while you work: illuminate runs a private copy of the app with sample data and pictures each screen again as you save files. So don\'t start the app, take screenshots or run a browser, and don\'t commit.';
const DRAWN = 'They are looking at drawings of the screens, not at the app running. Don\'t start the app, take screenshots or run a browser, and don\'t commit.';

/** What goes back: the reply, and what came of it. */
const whatToReturn = (o: { edits: boolean; drawn: boolean; versions: boolean }): string[] => [
  '- `concept`: your reply, as Markdown in a narrow column beside the screens. They see the screens, not files, so say things in terms of what is on them. `[words](box:<a screen\'s id>)` links them to that screen, and `[words](box:<a screen\'s id> "<what is on it>")` to something on it: the words it has in the drawing, exactly, or a CSS selector into the drawing for what has none or is larger (an icon, a card). A link takes them there on the canvas and outlines it, and when your reply comes in the canvas moves to what it links.',
  ...(o.versions ? ['- `versions`: screens as they could be, up to 6, each with a `name` of a few words. `screen` is the id of the screen it is a version of; leave it out for a screen the app doesn\'t have. Give `edits` to its drawing (`find` is text that is in it exactly once, `replace` what goes there; `all: true` to replace it everywhere), or a whole new `html`; `from`, another version\'s name, starts from that one instead; `css` is for what it needs besides the shared stylesheet; `light` when the phone\'s status bar has to be white.'] : []),
  ...(o.edits ? [] : ['- `edits` and `creates`: you can\'t edit files, so write a change to the code down here and illuminate makes it exactly so. In `edits`, `find` is text copied from the file that occurs exactly once in it and `replace` what goes in its place; `creates` are new files. Read each file before you change it.']),
  '- `flow`: true when, after your change to the code, the app has a screen more or less, or people get from one to another differently. The flow is then drawn again.',
  ...(o.drawn ? DRAWINGS_AFTER.map((l) => `- ${l}`) : []),
];

/** What the person said on the design page. How to answer it (words, a drawing, the change itself) is the agent's own call. */
export function chatPrompt(o: {
  map: CodeMap; flow: Flow; said: string; about: About;
  /** The screen that is open, and where it is in the running app. */
  screen: { id: string; name: string } | null; address: string | null;
  /** The plan for the flow, not built, in words. */
  plan: readonly string[];
  earlier: readonly Turn[]; edits: boolean;
  /** The drawings there are, and whether those are what they see (or the running app). */
  set: DrawingSet | null; drawn: boolean; mapId: string;
  /** Versions drawn earlier that this may be about. */
  versions: readonly { name: string; screen?: string; sketch: Sketch }[];
}): string {
  const open = o.screen;
  return [
    'The person is on illuminate\'s design page for this app: its screens on a canvas, and beside them this conversation with you. Reply the way you would in their terminal: same voice, same judgement.',
    '',
    `They said: "${o.said}"`,
    ...(open ? [`- They have the screen "${open.name}" (\`${open.id}\`) open${o.address ? `, at ${o.address} in the app` : ''}.`] : o.about.version ? [] : ['- They are looking at the whole flow.']),
    ...(o.about.version ? [`- On show is your version "${o.about.version}".`] : []),
    ...(o.about.on ? [`- They clicked ${pointedAt(o.about.on)}.`] : []),
    '',
    ...(o.earlier.length ? ['## The conversation so far on this page (oldest first)', ...o.earlier.flatMap(turnLines), ''] : []),
    '## The app\'s screens',
    ...screensOf(o.map),
    ...arrowsOf(o.flow),
    ...(o.plan.length ? ['', 'They have planned this for the flow on the canvas, and not had it built (they press Build for that):', ...o.plan.map((l) => `- ${l}`)] : []),
    '',
    ...(o.set ? [...drawingsSection(o.set, new Map(o.map.nodes.map((n) => [n.id, n.name])), open ? [open.id] : []), `The other screens' drawings are in \`.illuminate/drawings/${o.mapId}.json\`.`, ''] : []),
    ...o.versions.flatMap((v) => [`Your version "${v.name}"${v.screen ? ` of \`${v.screen}\`` : ''}:`, '```html', v.sketch.html, '```', ...(v.sketch.css ? ['```css', v.sketch.css, '```'] : []), '']),
    '## What you have here',
    o.edits ? '- The code, to read and to change, as in any conversation. What you change shows on the page with an Undo.' : '- The code, to read, and to change through what you return. What is changed shows on the page with an Undo.',
    ...(o.set ? [`- The canvas, to draw on. A version of a screen takes the screen's place there under its name, and with several they flip between them and pick.${o.edits ? ' `illuminate_draw` shows one straight away, while you go on (they see it before its code is written, or while you ask them something); in what you return, it comes with your reply.' : ''} Drawing changes nothing in the code.`] : []),
    `- ${o.drawn ? DRAWN : WATCHING}`,
    '',
    '## What to return',
    ...whatToReturn({ edits: o.edits, drawn: o.drawn, versions: !!o.set }),
  ].join('\n');
}

/** Versions that couldn't be shown, sent back once. */
export const versionsAgainPrompt = (problems: readonly string[]): string => ['illuminate couldn\'t show some of the versions you drew:', ...problems.map((p) => `- ${p}`), '', 'Return your reply again (`concept`), with only those in `versions`, put right. Everything else you returned has arrived.'].join('\n');

const screensOf = (map: CodeMap) => map.nodes.map((n) => `- \`${n.id}\` "${n.name}"${n.branch ? ` (on the way "${n.branch}")` : ''}: ${n.explain?.concept ?? ''} [${n.evidence.map((e) => `${e.file}:${e.line}`).join(', ')}]`);
const arrowsOf = (flow: Flow) => {
  const name = (id: string) => flow.screens.find((s) => s.id === id)?.name ?? id;
  return flow.arrows.map((a) => `- "${name(a.from)}" → "${name(a.to)}": ${a.label}`);
};

/** The plan as the agent needs it: each step, and what each new screen should hold. */
function planSection(map: CodeMap, flow: Flow, planned: Flow, steps: readonly FlowStep[], withDrawings = false): string[] {
  const added = steps.filter((s) => s.kind === 'add');
  return [
    '## The flow as it is',
    ...screensOf(map),
    ...arrowsOf(flow),
    '',
    '## What they planned, in order',
    ...planLines(flow, steps).map((l, i) => `${i + 1}. ${l}`),
    ...added.flatMap((s) => [
      '',
      `The new screen "${s.name}" (id \`${s.screen}\`): ${s.about || 'they said nothing more about it.'}`,
      ...(s.drawing && withDrawings ? ['They saw this drawing of it (its classes are those of the other drawings):', '```html', s.drawing.html, '```', ...(s.drawing.css ? ['```css', s.drawing.css, '```'] : [])] : []),
    ]),
    '',
    '## The flow as it should be',
    ...arrowsOf(planned),
  ];
}

export function lookPrompt(map: CodeMap, flow: Flow, planned: Flow, steps: readonly FlowStep[]): string {
  return [
    'The person is planning a change to the flow of this app on illuminate\'s design page. Nothing has been changed yet. Before they have it built, tell them what it would break or leave odd.',
    '',
    ...planSection(map, flow, planned, steps),
    '',
    'Read the code of the screens involved and look for what depends on the order: something a screen needs that an earlier one collects, a check that sends people back, a link or a back button to a screen that goes, a "step 2 of 4". Don\'t change anything.',
    '',
    'Return `summary`, one or two plain sentences with the answer (say so if nothing breaks), and `notes`: at most 5, each about one screen (`screen` is its id), a sentence saying what would go wrong there and what building it would do about it. Write for someone who designs the app and doesn\'t read code: no file or function names. Leave out what is obvious from the plan, and what you only suppose.',
  ].join('\n');
}

export function buildPrompt(o: { map: CodeMap; flow: Flow; planned: Flow; steps: readonly FlowStep[]; edits: boolean; found: string | null; /** They see drawings, not the running app. */ drawn: boolean }): string {
  return [
    'The person planned a change to the flow of this app on illuminate\'s design page and pressed Build. Build it now.',
    '',
    ...planSection(o.map, o.flow, o.planned, o.steps, true),
    ...(o.found ? ['', `What you told them it would affect: ${o.found}`] : []),
    '',
    '## How',
    '- A new screen is a real page or step of this app, made the way its other screens are: the same framework, routing, components, styles and tone. Where they saw a drawing of it, build it to look like that.',
    '- When a screen moves or goes, everything around it still has to work: what it needed from the screens before it, what later ones needed from it, checks that send people back, links, back buttons, "step 2 of 4". Fix what the change breaks.',
    '- When a screen is taken out, delete its code if nothing else uses it.',
    '- Build what is planned and nothing more. If something is really theirs to decide, ask them; otherwise pick what fits the app and say so in the report.',
    '',
    o.drawn ? DRAWN : WATCHING,
    '',
    '## What to return',
    ...whatToReturn({ edits: o.edits, drawn: o.drawn, versions: false }),
  ].join('\n');
}

/** After a change to the code: the flow's boxes and arrows brought up to it. It always shows the app as it is now. */
export function redrawPrompt(o: { map: CodeMap; report: CheckReport; written: readonly string[]; steps: readonly FlowStep[]; flow: Flow; /** The agent said the screens, or the ways between them, are others now. */ moved?: boolean; /** Boxes and arrows whose words name what was just changed. */ quoted?: readonly string[] }): string {
  const off = o.report.summary.unconfirmed > 0;
  return [
    'Now bring the flow on the design page up to the code as it is.',
    '',
    `Files written: ${o.written.join(', ') || 'none found'}.`,
    ...(o.steps.length ? ['', 'What was planned (you know what you built):', ...planLines(o.flow, o.steps).map((l) => `- ${l}`), 'A new screen keeps the id it was planned under: ' + (o.steps.flatMap((s) => (s.kind === 'add' ? [`"${s.name}" is \`${s.screen}\``] : [])).join(', ') || 'none planned') + '.'] : []),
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
