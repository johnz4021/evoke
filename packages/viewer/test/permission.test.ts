// What the page says while the agent waits for the person.
import { describe, expect, it } from 'vitest';
import { askingText } from '../src/asking-text';
import { initialState, reducer } from '../src/state';
import { workingOn } from '../src/working';

describe('waiting for the person', () => {
  it('says what it wants, or where to answer', () => {
    expect(askingText({ id: '1', what: 'run a command', detail: 'npm test' }, 'Claude')).toBe('Claude wants to run a command');
    expect(askingText({ id: '1', what: 'ask you something', inTerminal: true }, 'Claude')).toBe('Claude wants to ask you something. Answer in your terminal.');
    expect(askingText({ id: '1', what: '', inTerminal: true }, 'Claude')).toBe('Claude is waiting for you in your terminal.');
  });

  it('says so in place of "working", and goes back once it is answered', () => {
    const job = { kind: 'ask' as const, question: 'q', progress: [], building: { files: ['a.ts'] } };
    const asked = reducer({ ...initialState('m'), job }, { type: 'event', event: { type: 'asking', mapId: 'm', asking: [{ id: '1', what: 'run a command' }] } });
    expect(workingOn(asked.job!, 'Claude')).toBe('Claude is waiting for you');
    const after = reducer(asked, { type: 'event', event: { type: 'asking', mapId: 'm', asking: [] } });
    expect(workingOn(after.job!, 'Claude')).toBe('Claude is changing the code · 1 file');
  });
});
