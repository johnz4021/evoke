// What the page says while the agent waits for the person.
import { describe, expect, it } from 'vitest';
import { askingText } from '../src/asking-text';
import { initialState, reducer, type State } from '../src/state';
import type { ServerEvent } from '../src/types';
import { answersFrom, toggle } from '../src/questions-state';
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

describe('answering what the agent asks', () => {
  const questions = [{ question: 'When?', options: [{ label: 'Now' }, { label: 'Tonight' }] }, { question: 'Who?', many: true as const, options: [{ label: 'Patient' }, { label: 'Doctor' }] }];
  const none = { labels: [], own: '' };

  it('needs an answer to each, and keeps several choices in the order they were offered', () => {
    expect(answersFrom(questions, [none, none])).toBeNull();
    const when = toggle(toggle(none, 'Now', false), 'Tonight', false);
    const who = toggle(toggle(none, 'Doctor', true), 'Patient', true);
    expect(answersFrom(questions, [when, who])).toEqual({ 'When?': 'Tonight', 'Who?': 'Patient, Doctor' });
    expect(answersFrom(questions, [{ labels: [], own: ' at noon ' }, { ...toggle(who, 'Patient', true), own: 'the desk' }])).toEqual({ 'When?': 'at noon', 'Who?': 'Doctor, the desk' });
  });
});

describe('work that ends early', () => {
  const started = { type: 'job' as const, mapId: 'm', job: 'ask' as const, status: 'started' as const, question: 'Build it', at: 1 };
  const run = (...events: ServerEvent[]): State => events.reduce<State>((s, event) => reducer(s, { type: 'event', event }), { ...initialState('m'), phase: 'ready' });

  it('shows what was said and that it is stopping, then why it ended, until it starts again', () => {
    const s = run(started, { type: 'jobUpdate', mapId: 'm', change: { said: [{ text: 'Use the queue', passed: false }] } }, { type: 'jobUpdate', mapId: 'm', change: { stopping: true } });
    expect(s.job).toMatchObject({ said: [{ text: 'Use the queue', passed: false }], stopping: true });
    expect(workingOn(s.job!, 'Claude')).toBe('Stopping Claude after the step it\'s on');
    const ended = reducer(s, { type: 'event', event: { ...started, status: 'failed', error: 'You stopped this.' } });
    expect(ended).toMatchObject({ job: null, error: null, failure: { question: 'Build it', error: 'You stopped this.' } });
    expect(reducer(ended, { type: 'overview' }).failure).toBeNull();
    expect(reducer(ended, { type: 'event', event: started }).failure).toBeNull();
  });

  it('keeps a change that ended early with its reply, where it can be tried again', () => {
    const s = run(started, { ...started, status: 'failed', error: 'You stopped this.', answerId: 'a1' });
    expect(reducer(s, { type: 'overview' }).failure).toMatchObject({ answerId: 'a1' });
  });
});
