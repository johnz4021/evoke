import type { Asking } from './types';

/** What the agent is asking the person for, in a sentence. */
export function askingText(ask: Asking, agent: string): string {
  if (!ask.inTerminal) return `${agent} wants to ${ask.what}`;
  return ask.what ? `${agent} wants to ${ask.what}. Answer in your terminal.` : `${agent} is waiting for you in your terminal.`;
}
