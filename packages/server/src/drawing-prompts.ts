// What the agent is told when it draws an app's screens from their code (drawings.ts): the same rules for any kind of
// app. It writes HTML because that can be shown, changed and checked, whatever the app itself is written in.
import { FRAMES, type CodeMap } from '@evoke/core';
import type { DrawingSet, Sketch } from './drawings';

const size = (f: keyof typeof FRAMES) => `${FRAMES[f].width}×${FRAMES[f].height}`;

/** How a drawing is written, wherever it comes from. */
const LOOK_RULE = '`frame` is what people use the app in: `phone` ' + `(${size('phone')}), \`tablet\` (${size('tablet')}), \`browser\` (a web app: ${size('browser')}), \`window\` (a desktop app: ${size('window')}) or \`terminal\` (${size('terminal')})` + '. `css` is the stylesheet they share: the app\'s colours and type as variables and classes, its fonts, and a class for each component that comes back (its button, its card, its field). Keep it tight; no comments.';
const HTML_RULES = [
  '- `html` for each screen: the inside of the page, one outer element that fills it, using those classes, with `style="…"` for what only happens there. A reset takes away every browser default (headings, buttons and fields have no look of their own), so give everything its size, weight, padding and border; only a button\'s words are centred, as they always are. Lay out with flex and grid. No `vh`, no scripts, no animation, no comments.',
  '- The outer element is as tall as the screen. When the real one scrolls, let it be taller, with a bar that stays at the bottom at the very end.',
  `- On a phone or tablet the system's status bar (${FRAMES.phone.top}px on a phone, ${FRAMES.tablet.top}px on a tablet) and home indicator (${FRAMES.phone.bottom}px and ${FRAMES.tablet.bottom}px) are drawn for you, over your background: leave that room, as the app does. \`light\`: true when they need to be white. Draw everything else the platform gives the app (a navigation bar, a tab bar, switches, a sheet) the way that platform draws it. In a browser or a window, draw only the page, not the browser.`,
  '- Say what things are with the tag: `button`, `a`, `input` (with `placeholder` or `value`; its `color` is its placeholder\'s too), `textarea`, `label`, `img`, `h1` to `h3`, `p`. People click these to change them.',
  '- Icons: inline `svg`, close to the one the app uses. Pictures and fonts in the repo: `src="repo:assets/logo.png"`, `@font-face { … src: url(repo:assets/fonts/Inter.ttf) }`, with the path from the repo\'s root (fonts in `node_modules` too). For a photo the app would load, a map, a camera or a chart, draw something simple in its place that reads as that.',
];
const STATE_RULE = '- Draw a screen in the state its box is about, with everything loaded, as someone sees it then: no spinners, and nothing that isn\'t there in that state.';

/** Drawing the app's screens from its code. Said once in a session, with the first screens. */
const DRAW_RULES = [
  '## How to draw',
  'The aim: someone who knows the app looks at the drawing and takes it for a screenshot. Read what decides how it looks before you draw: the screen\'s own markup and styles, the components it uses, and the theme (colours, type sizes, fonts, spacing, corner radii). Work out the numbers and use them; one point, dp or sp is one CSS pixel.',
  `- \`look\`, once for all screens: ${LOOK_RULE}`,
  ...HTML_RULES,
  '- Words are copied from the code exactly, in the language the app uses. A program looks each one up in the files you name. What the app fills in (a name, a price, a date, a message, a count) isn\'t in the code: write something real-looking, the same people and things on every screen, and put `data-sample` on the smallest element that holds it.',
  '- `files`: every file you drew the screen from, from the repo\'s root: its own, its components, its theme, its texts. The drawing is marked out of date when one of them changes.',
  STATE_RULE,
];

/** Said where there is no look to go by: how it looks is the agent's to design then. */
const DESIGN = [
  '## How it should look',
  'Where there is no app here to take the look from, you are its designer, and how it looks is the first thing they judge. What they said or attached about it comes first. For the rest, start from the product\'s own world: who uses it, where and in what mood, and the things, places and print around it. Find an idea for the look that could only be this product\'s; if it is close to what you would draw for any app of its kind, look further. Carry it through: faces with character and real contrast in size (macOS and iOS come with far more than the system font), a few colours that each have a job, one memorable thing that comes back across the screens, and everything around it quiet. Make the parts first, as classes in the look, and build the screens from them.',
  'On each screen, know the one thing it is for and give that the room; let what is on it decide the layout, since not everything is a stack of cards. Where a picture, a shape or a position says something better than words, show it that way, and draw pictures and icons as finished artwork, not as placeholders. Some looks come out whatever the subject, so use them only if this one asks for them: cream with a serif and terracotta, near-black with one neon colour, everything in the same rounded card with a soft shadow, small capitals above every heading, purple gradients.',
  '',
];

/** Drawing screens that aren't in the code, where nothing was drawn before on this page. `look`: there is none to go by. */
export const newScreensRules = (look: boolean): string[] => [
  ...(look ? DESIGN : []),
  '## How to draw a new screen',
  ...(look ? [`- \`look\`, on a version of the flow: ${LOOK_RULE} If there is an app here already, it is the app's own look: read its theme and a few screens for it, and work out the numbers. If there isn't, it is yours to design (above); versions can each have their own. Leave it out to keep the look on show; \`look.add\` is for CSS it needs besides.`] : []),
  ...HTML_RULES,
  '- Words are the ones that would really be there. For what the app would fill in (a name, a price, a date), write something real-looking, the same people and things on every screen, with `data-sample` on the smallest element that holds it.',
  STATE_RULE,
];

const lines = (map: CodeMap, ids: readonly string[]) => map.nodes.filter((n) => ids.includes(n.id)).map((n) =>
  `- \`${n.id}\` "${n.name}"${n.branch ? ` (on the way "${n.branch}")` : ''}${n.explain?.concept ? `: ${n.explain.concept}` : ''} [${n.evidence.map((e) => `${e.file}:${e.line}`).join(', ')}]`);

export function drawScreensPrompt(o: { map: CodeMap; ids: readonly string[]; /** Every screen that will be asked for. */ all: readonly string[]; set: DrawingSet | null; first: boolean }): string {
  if (!o.first) return [
    'The next screens, drawn the same way, with the same people and things on them. Use the classes there are; `look.add` is for CSS these need besides.',
    '',
    ...lines(o.map, o.ids),
    '',
    'Return `screens` with `screen` (its id), `html`, `files`, and `light` where it is needed.',
  ].join('\n');
  return [
    `The person works on the design of this app on Evoke's design page ("${o.map.question}"). Draw its screens for them, from the code. The app isn't run: your drawings are what they see, point at and change.`,
    '',
    ...DRAW_RULES,
    '',
    ...(o.set ? [`## The look there is already (frame: ${o.set.frame})`, 'Other screens use it, so keep to it. `look.add` is for CSS that is missing; send a whole new `look.css` only if this one is wrong for the code as it is now.', '```css', o.set.css, '```', ''] : []),
    '## The screens to draw now',
    ...lines(o.map, o.ids),
    ...(o.all.length > o.ids.length ? ['', `They are waiting for these, so draw only these now; you'll be asked for the others next (${o.map.nodes.filter((n) => o.all.includes(n.id) && !o.ids.includes(n.id)).map((n) => `"${n.name}"`).join(', ')}). Make the look with all of them in mind.`] : []),
    '',
    `Return ${o.set ? '' : '`look` (`frame`, `css`) and '}\`screens\`, each with \`screen\` (its id), \`html\`, \`files\`, and \`light\` where it is needed.`,
  ].join('\n');
}

/** What wasn't right about drawings just returned. */
export function drawAgainPrompt(problems: readonly string[], look: boolean): string {
  return [
    'Evoke checked the drawings, and this isn\'t right:',
    ...problems.slice(0, 40).map((p) => `- ${p}`),
    '',
    'Words that aren\'t in the files: copy them as the code has them; if the app fills them in, put `data-sample` on the smallest element that holds them; if they come from another file, add it to `files`.',
    `Return only what changes: for each screen above, \`edits\` (\`find\` is text from your \`html\` that is in it exactly once, \`replace\` what goes there), or a whole new \`html\`; and \`files\` whole if it changes.${look ? ' The `look` is needed too, whole.' : ''}`,
  ].join('\n');
}

/** `drawings`, returned with a change that was built: what looks different now. */
export const DRAWINGS_AFTER = [
  '`drawings`: Evoke shows drawings of the screens, made from the code, not the running app. Return in `drawings.screens` each screen that looks different now from how it is drawn (`screen` is its id), and only those: usually `edits` (`find` is text that is in its drawing exactly once, `replace` what goes there; `all: true` to replace it everywhere), else a whole new `html`; `from`, a version\'s name, when you built it as that version shows it; and `files`, whole, if it is drawn from other files now. `drawings.look.add` is for CSS they need besides; it applies to every screen. Leave `drawings` out when nothing looks different from its drawing.',
];

/** The screens and their drawings, for work in a session that may not have made them. */
export function drawingsSection(set: DrawingSet, names: ReadonlyMap<string, string>, ids: readonly string[]): string[] {
  return [
    `## How the screens are drawn (${set.frame}, ${FRAMES[set.frame].width}×${FRAMES[set.frame].height})`,
    'The stylesheet they share:', '```css', set.css, '```',
    ...ids.filter((id) => set.screens[id]).flatMap((id) => [`\`${id}\` "${names.get(id) ?? id}":`, '```html', set.screens[id]!.html, '```']),
  ];
}

/** A planned screen that isn't in the app yet, drawn as if it were. */
export function drawPlannedPrompt(o: { id: string; name: string; about: string; set: DrawingSet | null; beside: readonly { id: string; name: string }[]; /** Its drawing so far, when they said something else about it. */ now?: Sketch }): string {
  return [
    `The person is adding a screen to this app's flow on Evoke's design page: "${o.name}".${o.about ? ` What they said about it: "${o.about}"` : ''} It isn't built. Draw it as it would look in the app, finished, so they can decide on it.`,
    '',
    ...(o.set
      ? [...drawingsSection(o.set, new Map(o.beside.map((b) => [b.id, b.name])), o.beside.map((b) => b.id)), '', 'It goes next to the screens above. Use their classes, their parts and their tone, so it looks like it was always there. You have all you need here; read nothing.']
      : [...DRAW_RULES, '', `It goes next to ${o.beside.map((b) => `"${b.name}"`).join(' and ')}. Read those screens and the theme for how the app looks, and return \`look\` too.`]),
    ...(o.now ? ['', 'This is how you drew it before; they have said more since:', '```html', o.now.html, '```'] : []),
    '',
    'What they said comes first; add only what the screen can\'t do without (its heading, the way on). Words are the ones that would really be there.',
    `Return \`screens\` with the one screen (\`screen\`: \`${o.id}\`) and its whole \`html\`, \`light\` if it is needed, and \`look.add\` for CSS it needs besides.`,
  ].join('\n');
}
