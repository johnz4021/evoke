// The values the frames on show share (drawn.tsx, and `evoke` in frame.ts). What is set in one frame is in all of them at
// once, before anything is asked of the server; what the person set is then kept there, in a version of theirs.
import { createContext, useCallback, useEffect, useMemo, useRef } from 'react';
import type { Values } from './frame-talk';

type Heard = (values: Values) => void;
export type Shared = {
  now: () => Values;
  /** Hears of every change but its own; returns what stops that. */
  join: (heard: Heard) => () => void;
  /** Something was set in the frame that listens with `heard`; `byHand`: by them, so it is kept. */
  set: (values: Values, heard: Heard, byHand: boolean) => void;
  /** Something a frame told: what it is called, and its words. */
  tell: (frame: string, text: string) => void;
};
/** Values that only the frames holding this share. `onSet` hears what was set in one of them. */
export function createShared(start: Values = {}, onSet: (set: Values) => void = () => {}, tell: Shared['tell'] = () => {}): Shared & { replace: (v: Values) => void } {
  let values = start;
  const all = new Set<Heard>();
  return {
    now: () => values,
    join(heard) { all.add(heard); return () => all.delete(heard); },
    set(set, heard, byHand) {
      values = { ...values, ...set };
      for (const h of all) if (h !== heard) h(values);
      if (byHand) onSet(set);
    },
    replace(v) {
      if (JSON.stringify(v) === JSON.stringify(values)) return;
      values = v;
      for (const h of all) h(values);
    },
    tell,
  };
}
export const SharedValues = createContext<Shared>(createShared());

/** How long after the last thing set it is kept: a drag sets many. */
const KEEP_MS = 180;
/**
 * The values of what is on show (`on`: which version, by a key of its own and by its name), kept on the server as they are set.
 * The first thing set in a version that isn't theirs starts one that is: `keep` returns its name, and goes on there.
 */
export function useShared(o: { on: string; name: string; values: Values | undefined; keep: (name: string, set: Values) => Promise<string>; onError: (e: Error) => void }) {
  const latest = useRef(o);
  latest.current = o;
  const due = useRef<Values | null>(null);
  const going = useRef<Promise<void> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  /** Where what is set goes: the version on show, or the one that was made of it meanwhile. */
  const into = useRef(o.name);
  const told = useRef<string[]>([]);
  const store = useMemo(() => createShared({}, (set) => {
    due.current = { ...due.current, ...set };
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), KEEP_MS);
  }, (frame, text) => { told.current = [...told.current, `${frame ? `“${frame}”: ` : ''}${text}`].slice(-10); }), []);
  const flush = useCallback(async (): Promise<string> => {
    clearTimeout(timer.current);
    while (going.current) await going.current;
    const set = due.current;
    if (set) {
      due.current = null;
      going.current = latest.current.keep(into.current, set).then((name) => { into.current = name; }, (e: Error) => {
        latest.current.onError(e);
        store.replace(latest.current.values ?? {});
      }).finally(() => { going.current = null; });
      await going.current;
      if (due.current) return flush();
    }
    return into.current;
  }, [store]);
  const values = JSON.stringify(o.values ?? {});
  useEffect(() => {
    // What is being set here is newer than what the server has; and it goes where it was set, before another is shown.
    if (due.current || going.current) {
      void flush().then((name) => {
        if (name === latest.current.name) return;
        into.current = latest.current.name;
        store.replace(latest.current.values ?? {});
      });
      return;
    }
    into.current = latest.current.name;
    store.replace(JSON.parse(values) as Values);
  }, [o.on, values, store, flush]);
  useEffect(() => () => clearTimeout(timer.current), []);
  /** What frames told since this was last asked for. */
  const takeTold = useCallback(() => told.current.splice(0), []);
  return { store, flush, takeTold };
}
