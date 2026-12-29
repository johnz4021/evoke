// What an agent is told in the middle of its work for illuminate, and what the page says when it stopped. The words are
// the same for both agents; how they reach each one is in its own file (claude-code.ts, codex.ts).
import type { Question } from '../agent';
import type { AtWork } from '../bridge';
import { plain } from './common';

/** What the person said on the page while the agent works. */
export const saidText = (said: readonly string[]): string => [
  `The person just said this on the illuminate page, about the work you are doing for it now:`,
  ...said.map((s) => `- ${s}`),
  'Take it in from here on, as part of this same work. If it changes something you already did, change that too. Don\'t start over, and mention in what you hand in how you took it in.',
].join('\n');

/** They pressed Stop on the page. `then`: what this agent does last, so what is said on the page keeps reaching it. */
export const stopText = (then: string): string =>
  `The person pressed Stop on the illuminate page. Stop the work you are doing for it now: change nothing more, and leave what you already changed as it is. Don't hand the request in. ${then}`;

/** The agent is about to end its turn with work for the page not handed in. */
export const reminder = (open: readonly AtWork[]): string => [
  `You haven't handed in your work for illuminate, and the person is waiting for it on the page: ${open.map((e) => `request ${e.id} (${e.label})`).join(', ')}.`,
  'Finish it and call illuminate_submit. If you can\'t finish it, call illuminate_fail and say why. If you need the person to decide something first, ask them: they can answer on the page.',
].join(' ');

/** The agent ended its turn, reminder or not. `last`: the last thing it said, which may be why. */
export function gaveUp(name: string, last = ''): string {
  const said = plain(last).replace(/\s+/g, ' ').trim();
  return `${name} stopped before finishing.${said ? ` The last thing it said: “${said.length > 300 ? `${said.slice(0, 300)}…` : said}”` : ''}`;
}

/** The questions in an agent's question tool (Claude Code's and Codex's look alike); null when the page couldn't show all of them. */
export function questionsOf(input: unknown): Question[] | null {
  const list = (input as { questions?: unknown } | null)?.questions;
  if (!Array.isArray(list) || !list.length || list.length > 6) return null;
  const out: Question[] = [];
  for (const q of list as Record<string, unknown>[]) {
    if (typeof q?.question !== 'string' || !q.question.trim() || q.question.length > 2000 || q.isSecret === true) return null;
    const options: Question['options'] = [];
    for (const o of Array.isArray(q.options) ? q.options as Record<string, unknown>[] : []) {
      if (typeof o?.label !== 'string' || !o.label.trim()) return null;
      options.push({ label: plain(o.label), ...(typeof o.description === 'string' && o.description ? { description: plain(o.description).slice(0, 600) } : {}) });
    }
    out.push({ question: plain(q.question), ...(typeof q.header === 'string' && q.header ? { header: plain(q.header).slice(0, 60) } : {}), options, ...(q.multiSelect === true ? { many: true as const } : {}) });
  }
  // Answers come back by question, so two the same couldn't be told apart.
  return new Set(out.map((q) => q.question)).size === out.length ? out : null;
}

/** Their answers, for an agent that reads them as text. */
export const answersText = (questions: readonly Question[], answers: Record<string, string>): string =>
  ['The person answered on the illuminate page:', ...questions.map((q) => `- ${q.question} → ${answers[q.question] ?? ''}`), 'Carry on with that.'].join('\n');
