// What the agent is told to find an app's screens and how people get from one to the next, and to put right what the
// checker couldn't confirm. What it is told in the conversation on a flow's page is in ux-prompts.ts, and for drawing
// screens in drawing-prompts.ts.
import type { CheckReport } from '@evoke/core';
import { imageList, type Attached } from './images';

/** What a screen and an arrow are, wherever the agent writes them: a new flow, and one brought up to the code. */
export const FLOW_RULES = [
  '- A screen is something a person looks at: a page, a dialog, a page in a state worth designing (an error, nothing there yet). `name` is what the person would call it ("Pick a time", "Your bookings"), never its component or address, 30 characters at most. `about` says in one sentence what someone does there.',
  '- An arrow is how the person gets from one screen to the next, and its `label` is what they do, short ("taps Book", "picks a date"), or what happens to them ("a day later, gets the email"). Where the way splits, draw an arrow to each next screen, each named for what they pick or what happens. What goes on behind the screens (requests, jobs, saving) is never a screen; it is part of the arrow.',
  '- The way most people go carries no `branch`. Every other way has a name in plain words ("Payment fails", "Signed in already"), and the screens and arrows only on it carry that as `branch`. At most 5.',
  '- `evidence`: at least one line of the code each. For a screen, the component that draws it (the line that defines it, or a line of what it shows); for an arrow, the line that takes the person there. `file` is repo-relative, `line` counts from 1, and `text` is copied exactly from that line, a distinctive piece of 10 to 80 characters. A program checks every one.',
  '- Never read or cite secret files (.env, keys).',
];

/** Finds the screens of what they want to work on. `typed` is all of what they typed. */
export const flowPrompt = (typed: string, headStart: string, images: readonly Attached[] = []): string => [
  'Someone is about to work on this project on a canvas. If what they mean is a part of the app people see, show it as a flow: its screens, in the order people go through them. Explore the code with Read, Grep and Glob, then return the flow as JSON. You can\'t edit anything.',
  '',
  '## What they want to work on',
  typed,
  ...(images.length ? ['', `They attached ${imageList(images)}. Open ${images.length === 1 ? 'it' : 'them'} if that helps to tell which part they mean; what to do with ${images.length === 1 ? 'it' : 'them'} comes after this.`] : []),
  '',
  '## The flow',
  '- Include every screen on the way, however many that is, and the few states that matter for the design. Leave out screens that aren\'t part of what they asked for.',
  ...FLOW_RULES,
  '- They may have asked for something the app doesn\'t have. If none of its screens are there yet, return `screens` and `arrows` empty: it is drawn as something new next. Don\'t put other screens in their place.',
  '- Or for something that isn\'t screens at all: how something in the project works or comes about, or something to make that isn\'t a page of the app. Return `screens` and `arrows` empty then too, with a `title`: you draw it next, as whatever shows it best, so stop looking as soon as you can tell.',
  '- Evoke shows the screens themselves; you are asked to draw them after this.',
  '',
  '## What to return',
  '- `title`: what this part of the app is called, in a few words, the way they would say it ("Signing up").',
  '- `screens`, in order: `id` (letters, digits, - and _), `name`, `about`, `evidence`, and `branch` where it has one.',
  '- `arrows`: `id`, `from` and `to` (screens\' ids), `label`, `evidence`, and `branch` where it has one.',
  '- `asks`: true when what they typed is more than which part of the app to show: something to change, a problem, a question. Show the app as it is all the same; their words come to you as the first message on the page.',
  '',
  '## Head start (from a quick automatic scan; it may be incomplete)',
  headStart,
].join('\n');

export const shapeRepairPrompt = (problems: readonly string[]): string => [
  'The flow you returned can\'t be shown yet:',
  ...problems.map((p) => `- ${p}`),
  '',
  'Return the complete corrected flow.',
].join('\n');

/** The screens and arrows whose lines the checker didn't find, and why. */
export const unconfirmedLines = (report: CheckReport): string[] => [
  ...Object.entries(report.nodes).filter(([, c]) => c.status === 'unconfirmed').map(([id, c]) => `- screen ${id}: ${c.reasons.join('; ')}`),
  ...Object.entries(report.edges).filter(([, c]) => c.status === 'unconfirmed').map(([id, c]) => `- arrow ${id}: ${c.reasons.join('; ')}`),
];

/** How changes to a flow are written, wherever only those are asked for. */
export const PATCH_RULE = 'Return only the changes, not the whole flow: each new or changed screen and arrow complete, with the same id, and the ids to drop in `remove`. Everything you leave out stays as it is.';

export const evidenceRepairPrompt = (report: CheckReport): string => [
  'A program re-read the code and couldn\'t find what these cite:',
  ...unconfirmedLines(report),
  '',
  'Correct each one (the exact text of the line, the right line number), or drop it if it isn\'t true.',
  '',
  PATCH_RULE,
].join('\n');

export const patchRepairPrompt = (problems: readonly string[]): string => [
  'Your changes to the flow couldn\'t be applied, so none of them were:',
  ...problems.map((p) => `- ${p}`),
  '',
  'Return all of them again, corrected.',
].join('\n');
