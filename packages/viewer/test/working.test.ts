// What the page says while the agent works, and while it waits for the person.
import { describe, expect, it } from 'vitest';
import { askingText } from '../src/asking-text';
import { answersFrom, toggle } from '../src/questions-state';
import type { ServerEvent } from '../src/types';
import { onEvent, START, type Page } from '../src/ux-state';
import { workingOn } from '../src/working';

const started: ServerEvent = { type: 'job', mapId: 'm', job: 'ask', status: 'started', question: 'Make it warmer', at: 1 };
const run = (...events: ServerEvent[]): Page => events.reduce((p, e) => onEvent(p, e, 'm'), START);

describe('while the agent works', () => {
  it('says it is changing the code once files it wrote turn up, and only on that flow\'s page', () => {
    expect(workingOn(run(started).job!, 'Claude')).toBe('Claude is working');
    const p = run(started, { type: 'building', mapId: 'm', building: { files: ['a.ts', 'b.ts'] } }, { type: 'building', mapId: 'other', building: { files: ['c.ts'] } });
    expect(workingOn(p.job!, 'Codex')).toBe('Codex is changing the code · 2 files');
    expect(workingOn({ ...p.job!, building: { files: ['a.ts'] } }, 'Claude')).toBe('Claude is changing the code · 1 file');
    const over = onEvent(p, { ...started, status: 'done' } as ServerEvent, 'm');
    expect(over.job).toBeNull();
    expect(onEvent(over, { type: 'building', mapId: 'm', building: { files: ['a.ts'] } }, 'm').job).toBeNull();
  });

  it('says it is waiting for them instead, and goes back once that is answered', () => {
    const p = run(started, { type: 'building', mapId: 'm', building: { files: ['a.ts'] } }, { type: 'asking', mapId: 'm', asking: [{ id: '1', what: 'run a command' }] });
    expect(workingOn(p.job!, 'Claude')).toBe('Claude is waiting for you');
    expect(workingOn(onEvent(p, { type: 'asking', mapId: 'm', asking: [] }, 'm').job!, 'Claude')).toBe('Claude is changing the code · 1 file');
  });

  it('keeps what was said meanwhile, and says it is stopping', () => {
    const p = run(started, { type: 'jobUpdate', mapId: 'm', change: { said: [{ text: 'Use the queue', passed: false }] } }, { type: 'jobUpdate', mapId: 'm', change: { stopping: true } });
    expect(p.job).toMatchObject({ said: [{ text: 'Use the queue', passed: false }], stopping: true });
    expect(workingOn(p.job!, 'Claude')).toBe('Stopping Claude after the step it\'s on');
  });
});

describe('waiting for the person', () => {
  it('says what it wants, or where to answer', () => {
    expect(askingText({ id: '1', what: 'run a command', detail: 'npm test' }, 'Claude')).toBe('Claude wants to run a command');
    expect(askingText({ id: '1', what: 'ask you something', inTerminal: true }, 'Claude')).toBe('Claude wants to ask you something. Answer in your terminal.');
    expect(askingText({ id: '1', what: '', inTerminal: true }, 'Claude')).toBe('Claude is waiting for you in your terminal.');
  });

  it('needs an answer to each question, and keeps several choices in the order they were offered', () => {
    const questions = [{ question: 'When?', options: [{ label: 'Now' }, { label: 'Tonight' }] }, { question: 'Who?', many: true as const, options: [{ label: 'Patient' }, { label: 'Doctor' }] }];
    const none = { labels: [], own: '' };
    expect(answersFrom(questions, [none, none])).toBeNull();
    const when = toggle(toggle(none, 'Now', false), 'Tonight', false);
    const who = toggle(toggle(none, 'Doctor', true), 'Patient', true);
    expect(answersFrom(questions, [when, who])).toEqual({ 'When?': 'Tonight', 'Who?': 'Patient, Doctor' });
    expect(answersFrom(questions, [{ labels: [], own: ' at noon ' }, { ...toggle(who, 'Patient', true), own: 'the desk' }])).toEqual({ 'When?': 'at noon', 'Who?': 'Doctor, the desk' });
  });
});
