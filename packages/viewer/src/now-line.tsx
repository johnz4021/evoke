// What the agent is on right now, under a message being worked on.
import { useEffect, useState } from 'react';
import type { Now, Running } from './types';

/** A time as Claude Code shows it: "12s", "1m 05s". */
const duration = (ms: number): string => {
  const sec = Math.max(0, Math.round(ms / 1000));
  return sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, '0')}s`;
};

/** Something running shows once it has run this long, so quick steps (reading, searching) never flicker past. */
const SHOW_AFTER_MS = 10_000;

/**
 * What the agent is on right now, from its own program's hooks: the latest thing it wrote between steps, and what has
 * been running for a while, each with how long. One place that updates, not a log.
 */
export function NowLine({ now }: { now: Now }) {
  const [t, setT] = useState(() => Date.now());
  useEffect(() => {
    const i = setInterval(() => setT(Date.now()), 1000);
    return () => clearInterval(i);
  }, []);
  const long = now.running.filter((r) => t - r.since >= SHOW_AFTER_MS);
  const helpers = long.filter((r) => r.kind === 'helper');
  const shown = [...long.filter((r) => r.kind !== 'helper'), ...(helpers.length > 1 ? [] : helpers)];
  if (!now.words && !long.length) return null;
  const what = (r: Running) => (r.code ? <code>{r.what.length > 90 ? `${r.what.slice(0, 90)}…` : r.what}</code> : r.what);
  return (
    <div className="now" aria-live="polite">
      {now.words && <p className="now-words">{now.words}</p>}
      {(shown.length > 0 || helpers.length > 1) && (
        <ul className="now-running">
          {shown.map((r, i) => (
            <li key={`${r.kind}-${r.since}-${i}`}>
              {r.kind === 'left' ? <>Left running: {what(r)}</> : r.kind === 'helper' ? <>Helper: {r.what || 'working on part of it'}</> : what(r)}
              <span className="elapsed"> · {duration(t - r.since)}</span>
            </li>
          ))}
          {helpers.length > 1 && <li>{helpers.length} helpers working<span className="elapsed"> · {duration(t - Math.min(...helpers.map((h) => h.since)))}</span></li>}
        </ul>
      )}
    </div>
  );
}
