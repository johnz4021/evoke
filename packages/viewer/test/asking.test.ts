// Where things are said about a flow: on its page, or (Codex) in the unpaired chat.
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT, asksInChat, updatedAgent } from '../src/asking';

const codex = { name: 'Codex', asks: 'chat' as const };

describe('where to say something', () => {
  it('is the page unless the agent asks in its chat', () => {
    expect(asksInChat(DEFAULT_AGENT)).toBe(false);
    expect(asksInChat(codex)).toBe(true);
  });

  it('keeps a live pairing when an earlier page load arrives late', () => {
    const paired = { name: 'Codex', asks: 'page' as const };
    expect(updatedAgent(codex, paired)).toEqual(paired);
    expect(updatedAgent(paired, codex)).toEqual(paired);
  });

  it('takes the server\'s word over the page\'s own default, so an unpaired Codex page asks in the chat', () => {
    expect(updatedAgent(DEFAULT_AGENT, codex)).toEqual(codex);
  });
});
