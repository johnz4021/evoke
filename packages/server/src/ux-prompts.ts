// What the agent is told in the conversation on a flow's page (ux.ts): answer what the person says there, and bring the
// flow up to the code after a change. Finding the flow in the first place is in prompts.ts.
import type { CheckReport, CodeMap, Values } from '@evoke/core';
import type { Flow, NewScreen } from './flow';
import { DRAWINGS_AFTER, drawingsSection, FRAME_RULES, newScreensRules, sketchLines } from './drawing-prompts';
import { aboutText, pointedAt, saidAbout, saidWith, type About, type Picked, type PointedAt } from './about';
import type { Board } from './board';
import type { DrawingSet, Sketch } from './drawings';
import { imageList, type Attached } from './images';
import { written } from './maker';
import { FLOW_RULES, PATCH_RULE, unconfirmedLines } from './prompts';

export { pointedAt, saidAbout, type About, type Picked, type PointedAt };
export type Turn = About & { said: string; reply: string; changed: boolean; undone: boolean; versions: { name: string; screen?: string; flow?: boolean }[] };
const turnLines = (t: Turn): string[] => [
  `- They${aboutText(t) ? `, about ${aboutText(t)}` : ''}: "${saidWith(t.said, t)}"`,
  `  You: ${t.reply}${t.versions.length ? ` (You drew ${t.versions.map((v) => `"${v.name}"${v.flow ? ' of the flow' : v.screen ? ` of "${v.screen}"` : ''}`).join(', ')}.)` : ''}${t.undone ? ' (They undid the change you made to the code.)' : t.changed ? ' (You changed the code.)' : ''}`,
];

/** What they see while the agent works, and what therefore isn't needed. */
const WATCHING = 'They are looking at the app\'s own screens while you work: Evoke runs a private copy of the app with sample data and pictures each screen again as you save files. So don\'t start the app, take screenshots or run a browser, and don\'t commit.';
const DRAWN = 'They are looking at drawings of the screens, not at the app running. Don\'t start the app, take screenshots of it or run a browser, and don\'t commit.';

/** Pictures they attached: what they are for is in what they said. */
const attachedRule = (draws: boolean, edits: boolean) => `- The pictures they attached, kept in the project. One can be something to go by (another app, a sketch on paper, a mood) or something to put on a screen (their logo, a photo); what they said tells you which.${draws ? ' A drawing shows one with `src="repo:<its path>"`.' : ''} The app doesn't read \`.evoke/\`: ${edits ? 'when you build a screen that has one on it, copy it to where the app keeps its pictures and use that copy.' : 'you can\'t copy a picture into it from here, so when you build a screen that has one on it, say where to put it.'}`;

/** What goes back: the reply, and what came of it. */
const whatToReturn = (o: { edits: boolean; drawn: boolean; versions: boolean; /** Nothing has a look yet. */ look: boolean }): string[] => [
  '- `concept`: your reply, as Markdown in a narrow column beside the screens. They see the screens, not files, so say things in terms of what is on them. `[words](box:<a screen\'s id>)` links them to that screen, and `[words](box:<a screen\'s id> "<what is on it>")` to something on it: the words it has in the drawing, exactly, or a CSS selector into the drawing for what has none or is larger (an icon, a card). A link takes them there on the canvas and outlines it, and when your reply comes in the canvas moves to what it links.' + (o.versions ? ' When you draw, keep your reply short: the drawing is most of your answer, and they look at it first. Say only what it can\'t show and they need to know or decide, and link the few places worth looking at, in the order to look at them.' : ''),
  ...(o.versions ? ['- `versions`: screens, or the flow, as they could be, up to 6, each with a `name` of a few words. For a screen, `screen` is the id of the screen it is a version of; leave it out for a screen the app doesn\'t have. Give `edits` to its drawing (`find` is text that is in it exactly once, `replace` what goes there; `all: true` to replace it everywhere), or a whole new `html`; `from`, another version\'s name, starts from that one instead; `css` is for what it needs besides the shared stylesheet; `light` when the phone\'s status bar has to be white; `script`, `frame` and `size` are for what isn\'t a still screen (What a frame can be). For the flow, give `flow` instead: `arrows`, every way there is in it as it should be (`from` and `to` are screens\' ids; `label` only where it is new or should say something else; `branch`, the name of the way it is on, when that isn\'t the main one), and `screens`, only those the app doesn\'t have: an `id` it keeps once built, `name`, `about`, `branch`, and its drawing as above (`from` can be a screen\'s id here); `values` and `at` where they help. A screen that is new in another version goes by its id.' + (o.look ? ' `look` is how its screens look (below).' : '') + ' Evoke compares it with the flow as it is and shows what is new, moved or gone, so don\'t say so yourself.'] : []),
  ...(o.edits ? [] : ['- `edits` and `creates`: you can\'t edit files, so write a change to the code down here and Evoke makes it exactly so. In `edits`, `find` is text copied from the file that occurs exactly once in it and `replace` what goes in its place; `creates` are new files. Read each file before you change it.']),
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
  flows: readonly { name: string; theirs: boolean; onShow: boolean; /** It has a look of its own. */ look?: boolean; lines: readonly string[]; board?: Board; to: Flow; add: readonly NewScreen[] }[];
  /** What the frames of the flow as it is share, and where they stand. */
  board?: Board;
  earlier: readonly Turn[]; edits: boolean;
  /** The drawings there are, and whether those are what they see (or the running app). */
  set: DrawingSet | null; drawn: boolean; mapId: string;
  /** Versions drawn earlier that this may be about. */
  versions: readonly { name: string; screen?: string; sketch: Sketch }[];
  /** Their other flows in this project. */
  others: readonly { id: string; title: string }[];
  /** What is changed can be undone on the page: the project is a git repo with a commit. */
  undo: boolean;
  /** They attached pictures, now or earlier. */
  images: boolean;
  /** The page has no title but what they typed. */
  untitled: boolean;
}): string {
  const open = o.screen;
  // Not in the app yet: everything there is to see here is a version of it.
  const empty = !o.map.nodes.length;
  const draws = !!o.set || empty;
  const look = empty && (!o.set || o.flows.some((v) => v.look));
  return [
    'The person is on a page of Evoke\'s: a canvas with what they are working on, the screens of their app or anything else that can be looked at, and beside it this conversation with you. Reply the way you would in their terminal: same voice, same judgement.',
    '',
    `They said: "${o.said}"`,
    ...(o.about.images?.length ? [`- They attached ${imageList(o.about.images)}. Open ${o.about.images.length === 1 ? 'it' : 'each'} before you answer.`] : []),
    ...(open ? [`- They have the screen "${open.name}" (\`${open.id}\`) open${o.address ? `, at ${o.address} in the app` : ''}.`] : o.about.version ? [] : empty && !o.flows.length ? ['- The canvas is empty.'] : ['- They are looking at the whole flow.']),
    ...(o.about.version ? [`- On show is your version "${o.about.version}".`] : []),
    ...o.flows.filter((v) => v.onShow).map((v) => `- On show is ${v.theirs ? 'their own' : 'your'} version of the flow, "${v.name}".`),
    ...(o.about.place ? [`- They said it at a place on the canvas: ${o.about.place}.`] : []),
    ...(o.about.picked ? [`- They picked ${o.about.picked.length === 1 ? 'a screen' : `${o.about.picked.length} screens`} on the canvas: ${o.about.picked.map((s) => `"${s.name}" (\`${s.id}\`)`).join(', ')}.`] : []),
    ...(o.about.set ? [`- In it they set: ${JSON.stringify(o.about.set)}.`] : []),
    ...(o.about.told?.length ? ['- What the frames they operated told since they last said something:', ...o.about.told.map((t) => `  - ${t}`)] : []),
    ...(o.about.on ? [`- They clicked ${pointedAt(o.about.on)}.`] : []),
    '',
    ...(o.earlier.length ? ['## The conversation so far on this page (oldest first)', ...o.earlier.flatMap(turnLines), ''] : []),
    '## The app\'s screens',
    ...(empty ? [`There are none: this page ("${o.map.question}") is about something the app doesn't have yet, or that isn't screens, or there is no app here. What you draw as a version of the flow is what they see. Whether to talk or to draw is yours to judge, as in any conversation: an idea that is still open may need talking through before there is anything to draw.${o.edits && !o.flows.length ? ' When you do draw, start with cards, which take seconds to write (screens with only `about`, and a `look` with only its `frame`), since their canvas stays empty until you first call `evoke_draw`; then work it out and draw. The cards settle nothing: change, merge or drop screens as the idea grows.' : ''}`] : screensOf(o.map)),
    ...arrowsOf(o.flow),
    '',
    ...(o.board?.values ? ['What its frames share now (`values`):', '```json', JSON.stringify(o.board.values), '```', ''] : []),
    ...flowSection(o.flows),
    ...(o.set ? [...drawingsSection(o.set, new Map(o.map.nodes.map((n) => [n.id, n.name])), open ? [open.id] : (o.about.picked ?? []).map((s) => s.id)), `The other screens' drawings are in \`.evoke/drawings/${o.mapId}.json\`.`, ''] : []),
    ...(empty ? [...newScreensRules(look), ''] : []),
    ...(draws ? [...FRAME_RULES, ''] : []),
    ...o.versions.flatMap((v) => [`Your version "${v.name}"${v.screen ? ` of \`${v.screen}\`` : ''}:`, ...sketchLines(v.sketch), '']),
    '## What you have here',
    o.edits ? o.undo ? '- The code, to read and to change, as in any conversation. What you change shows on the page with an Undo.' : '- The code, to read and to change, as in any conversation. What you change shows on the page.' : '- The code, to read, and to change through what you return. What is changed shows on the page with an Undo.',
    ...(o.undo ? [] : ['- No Undo yet, though: this folder isn\'t a git repo with a commit. Say so before you change code here, and offer to set one up.']),
    ...(draws ? [`- The canvas, to draw on. A version of a screen takes the screen's place there under its name, one of the flow the flow's, and with several they flip between them and pick. They change the flow there themselves too, which makes a version of their own. A version of the flow can be as far along as helps: a single screen, the few that carry the idea with the rest as cards that only have their \`about\`, or all of it. Drawn again under the same \`name\`, it goes on from what is there: a screen you leave out \`html\` for keeps its drawing. Versions can be different ideas of how the thing works, not only of how it looks.${o.edits ? ' `evoke_draw` shows one straight away, while you go on (they see it before its code is written, or while you ask them something); in what you return, it comes with your reply. `evoke_look` shows you a drawing as they see it, any you made or the app\'s own: what you wrote is markup, and what overlaps, is cut off or falls flat only shows in the picture. It can also operate one first (`do`), as they would, which is how you find out whether what you made works.' : ''} Drawing changes nothing in the code.`] : []),
    ...(o.images ? [attachedRule(draws, o.edits)] : []),
    `- ${o.drawn ? DRAWN : WATCHING}`,
    '',
    '## What to return',
    ...whatToReturn({ edits: o.edits, drawn: o.drawn, versions: draws, look }),
    ...(o.untitled ? ['- `title`: what this page is about, in a few words ("Signing up"), for its heading and their list of flows.'] : []),
    ...(o.others.length ? ['', '## Their other flows (for `another`)', ...o.others.map((f) => `- \`${f.id}\` "${f.title}"`)] : []),
  ].join('\n');
}

/** Versions that couldn't be shown, sent back once. */
export const versionsAgainPrompt = (problems: readonly string[]): string => ['Evoke couldn\'t show some of the versions you drew:', ...problems.map((p) => `- ${p}`), '', 'Return your reply again (`concept`), with only those in `versions`, put right. Everything else you returned has arrived.'].join('\n');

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
      ...(v.board?.values ? ['What its frames share now (`values`; on your part of it, leave `values` out to keep them):', '```json', JSON.stringify(v.board.values), '```'] : []),
      ...(v.board?.at ? [`Where they stand (\`at\`): ${JSON.stringify(v.board.at)}`] : []),
      'All of it:',
      ...arrowsOf(v.to),
      ...v.add.flatMap((s) => [
        `The new screen "${s.name}" (id \`${s.id}\`): ${s.about || 'nothing more was said about it.'}`,
        ...(s.drawing ? sketchLines(s.drawing) : []),
      ]),
      '',
    ]),
    'What is built is what was decided on, not the drawing of it: what they set and what the frames work out goes into the project where such things are kept there, in its own form (or, where there is nothing yet, in the form this work is usually kept in), and frames that were only for seeing or trying it stay here. Built, a new screen of the app is a real one, made the way its others are, and looks like its drawing. Whatever counted on the order before still has to work: what a screen needs from an earlier one, checks that send people back, links and back buttons, "step 2 of 4".',
    '',
  ];
}

/** After a change to the code: the flow's screens and arrows brought up to it. It always shows the app as it is now. */
export function redrawPrompt(o: { map: CodeMap; report: CheckReport; written: readonly string[]; /** The version of the flow that was built: what it changed, and its new screens. */ built: { lines: readonly string[]; add: readonly NewScreen[] } | null; /** The agent said the screens, or the ways between them, are others now. */ moved?: boolean; /** Screens and arrows whose words name what was just changed. */ quoted?: readonly string[] }): string {
  const off = o.report.summary.unconfirmed > 0;
  return [
    'Now bring the flow on the design page up to the code as it is.',
    '',
    `Files written: ${o.written.join(', ') || 'none found'}.`,
    ...(o.built ? ['', 'What the version you built changes (you know what you built):', ...o.built.lines.map((l) => `- ${l}`), ...(o.built.add.length ? [`A new screen keeps the id it has there: ${o.built.add.map((s) => `"${s.name}" is \`${s.id}\``).join(', ')}.`] : [])] : []),
    ...(o.moved ? ['', 'You said the app now has other screens or other ways between them: draw those in. A new screen you have already named in what you returned keeps that id.'] : []),
    ...(off ? ['', 'A program re-read the code and can\'t find what these cite any more:', ...unconfirmedLines(o.report)] : []),
    ...(o.quoted?.length ? ['', `These name something on a screen that was just changed, so their words may be out of date: ${o.quoted.map((id) => `\`${id}\``).join(', ')}.`] : []),
    '',
    '## The flow as it is drawn now (JSON)',
    JSON.stringify(written(o.map)),
    '',
    '## How',
    '- It shows the app as it is now, nothing else. A screen that is gone goes in `remove`, and so do its arrows.',
    '- Where the work isn\'t the screens of an app, its frames are the screens here, each under the id it has: a frame cites the lines that hold what it shows, and one that shows what is worked out from others cites a line it is worked out from. Keep every frame of what you built that way.',
    ...FLOW_RULES,
    '',
    `${PATCH_RULE} If nothing in it changed, return empty lists.`,
  ].join('\n');
}
