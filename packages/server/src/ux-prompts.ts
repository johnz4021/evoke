// What the agent is told for work asked for on a design map's page (ux.ts): draw the app as its flow of screens, change
// one thing on a screen, say what a planned change to the flow would break, build it, and bring the flow up to date.
import type { CheckReport, CodeMap, MapNode } from '@illuminate/core';
import { planLines, type Flow, type FlowStep } from './flow';
import { DRAWINGS_AFTER } from './drawing-prompts';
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

const where = (screen: MapNode, address: string | null) => [
  `- The screen: "${screen.name}"${address ? `, at ${address} in the app` : ''}${screen.explain?.concept ? ` (${screen.explain.concept})` : ''}.`,
  `- Its code: ${screen.evidence.map((e) => `${e.file}:${e.line}`).join(', ')}.`,
];

/** How the change comes back: the agent makes it itself, or (read-only) writes it down exactly for illuminate to make. */
const howToAnswer = (edits: boolean, drawn: boolean): string[] => [...(edits
  ? ['When it is done, return a report for them: `concept` says what changed on the screen, in a sentence or two, in the words of someone looking at it (no file names, no code), and anything they should know. Leave `notes` out.']
  : [
      'You can\'t edit files. Return the change and illuminate makes it exactly as you write it: `edits` (`find` is text copied from the file that occurs exactly once in it, `replace` what goes in its place) and `creates` (new files). Read each file before you change it.',
      '`summary` tells the person what changed on the screen, in a sentence or two, in the words of someone looking at it (no file names, no code), and anything they should know.',
    ]), ...(drawn ? DRAWINGS_AFTER : [])];

const WATCHING = 'They are looking at the app\'s own screens while you work: illuminate runs a private copy of the app with sample data and pictures each screen again as you save files. So don\'t start the app, take screenshots or run a browser, and don\'t commit.';
const DRAWN = 'They are looking at drawings of the screens, not at the app running. Don\'t start the app, take screenshots or run a browser, and don\'t commit.';

export function editPrompt(o: { screen: MapNode; address: string | null; on: PointedAt | null; said: string; edits: boolean; earlier: readonly string[]; /** They see a drawing of it: the one you just made of this change, or how the screen is. Null: the running app. */ drawn: 'change' | 'screen' | null; more?: readonly string[] }): string {
  return [
    'The person is looking at a screen of this app on illuminate\'s design page and wants something changed.',
    '',
    ...where(o.screen, o.address),
    o.on ? `- They clicked ${pointedAt(o.on)}.` : '- They clicked nothing in particular: it is about the screen as a whole.',
    `- They said: "${o.said}"`,
    ...(o.more?.length ? o.more.map((m) => `- And then: "${m}"`) : []),
    ...(o.earlier.length ? ['', 'What they asked for on this page before, oldest first:', ...o.earlier.map((e) => `- ${e}`)] : []),
    '',
    ...(o.drawn === 'change' ? ['You just drew this change, and they are looking at that drawing: build it so the app looks like it.', ''] : []),
    'Make that change now, and only that:',
    '- Use what the app already has: its components, its styles, its words for things. The result should look as if it had always been there.',
    '- If what they pointed at is used on other screens too, change it where it is defined, unless they said it is only for this screen, and say which other screens changed with it.',
    '- Follow the change through: whatever else says or relies on the same thing (a test, a label elsewhere that names this button) changes with it.',
    '- If they asked a question rather than for a change, answer it and change nothing.',
    '',
    o.drawn ? DRAWN : WATCHING,
    '',
    ...howToAnswer(o.edits, !!o.drawn),
  ].join('\n');
}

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

export function buildPrompt(o: { map: CodeMap; flow: Flow; planned: Flow; steps: readonly FlowStep[]; edits: boolean; found: string | null; /** They see drawings, not the running app. */ drawn: boolean; more?: readonly string[] }): string {
  return [
    'The person planned a change to the flow of this app on illuminate\'s design page and pressed Build. Build it now.',
    '',
    ...planSection(o.map, o.flow, o.planned, o.steps, true),
    ...(o.found ? ['', `What you told them it would affect: ${o.found}`] : []),
    ...(o.more?.length ? ['', 'While you worked, they also said:', ...o.more.map((m) => `- ${m}`)] : []),
    '',
    '## How',
    '- A new screen is a real page or step of this app, made the way its other screens are: the same framework, routing, components, styles and tone. Where they saw a drawing of it, build it to look like that.',
    '- When a screen moves or goes, everything around it still has to work: what it needed from the screens before it, what later ones needed from it, checks that send people back, links, back buttons, "step 2 of 4". Fix what the change breaks.',
    '- When a screen is taken out, delete its code if nothing else uses it.',
    '- Build what is planned and nothing more. If something is really theirs to decide, ask them; otherwise pick what fits the app and say so in the report.',
    '',
    o.drawn ? DRAWN : WATCHING,
    '',
    ...howToAnswer(o.edits, o.drawn),
  ].join('\n');
}

/** After a change to the code: the flow's boxes and arrows brought up to it. It always shows the app as it is now. */
export function redrawPrompt(o: { map: CodeMap; report: CheckReport; written: readonly string[]; steps: readonly FlowStep[]; flow: Flow; /** Boxes and arrows whose words name what was just changed. */ quoted?: readonly string[] }): string {
  const off = o.report.summary.unconfirmed > 0;
  return [
    'Now bring the flow on the design page up to the code as it is.',
    '',
    `Files written: ${o.written.join(', ') || 'none found'}.`,
    ...(o.steps.length ? ['', 'What was planned (you know what you built):', ...planLines(o.flow, o.steps).map((l) => `- ${l}`), 'A new screen keeps the id it was planned under: ' + (o.steps.flatMap((s) => (s.kind === 'add' ? [`"${s.name}" is \`${s.screen}\``] : [])).join(', ') || 'none planned') + '.'] : []),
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
