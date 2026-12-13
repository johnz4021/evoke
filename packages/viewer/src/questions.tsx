// What the agent wants the person to decide: each question with its choices, and room for an answer of their own.
import { useState } from 'react';
import type { Asking } from './types';
import { answersFrom, toggle, type Picked } from './questions-state';

export function Questions({ questions, disabled, handTo, onAnswer, onHand }: { questions: NonNullable<Asking['questions']>; disabled: boolean; handTo?: string; onAnswer: (answers: Record<string, string>) => void; onHand: () => void }) {
  const [picked, setPicked] = useState<Picked[]>(() => questions.map(() => ({ labels: [], own: '' })));
  // One question with one answer: pressing a choice answers it.
  const atOnce = questions.length === 1 && !questions[0]!.many;
  const answers = answersFrom(questions, picked);
  const change = (i: number, p: Picked) => setPicked((all) => all.map((x, j) => (j === i ? p : x)));
  return (
    <form className="questions" onSubmit={(e) => { e.preventDefault(); if (answers && !disabled) onAnswer(answers); }}>
      {questions.map((q, i) => {
        const p = picked[i]!;
        return (
          <fieldset key={q.question} className="question" disabled={disabled}>
            <legend>{q.question}</legend>
            {q.many && <p className="muted small">Pick any that fit.</p>}
            {q.options.map((o) => {
              const on = p.labels.includes(o.label);
              return (
                <button key={o.label} type="button" className={on ? 'choice on' : 'choice'} aria-pressed={atOnce ? undefined : on} onClick={() => (atOnce ? onAnswer({ [q.question]: o.label }) : change(i, toggle(p, o.label, !!q.many)))}>
                  <span className="choice-label">{o.label}</span>
                  {o.description && <span className="muted small">{o.description}</span>}
                </button>
              );
            })}
            <input className="choice-own" value={p.own} placeholder={q.options.length ? 'Or write your own answer' : 'Your answer'} aria-label={`Your own answer to: ${q.question}`} onChange={(e) => change(i, { labels: q.many ? p.labels : [], own: e.target.value })} />
          </fieldset>
        );
      })}
      <div className="btns">
        {(!atOnce || picked[0]!.own.trim()) && <button type="submit" className="btn primary" disabled={disabled || !answers}>Answer</button>}
        {handTo && <button type="button" className="btn" disabled={disabled} onClick={onHand}>Answer in {handTo}</button>}
        {!handTo && <span className="muted small">You can also answer in your terminal.</span>}
      </div>
    </form>
  );
}
