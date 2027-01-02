// The values the frames of a flow share: what the agent named and gave a start (a gap, the order of some shots, whether
// cancelled ones count), and what the person set by operating a frame. Any JSON. What they changed is worked out here, by
// code, and said in words, so the agent hears exactly that and nobody has to describe it.
export type Values = Record<string, unknown>;

/** The most a flow's values may take up, as JSON. */
export const MAX_VALUES = 200_000;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** JSON with its keys in one order, so the same thing always reads the same. */
const plain = (v: unknown): string => JSON.stringify(v, (_, x: unknown) => (isObject(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? 'null';
export const sameValue = (a: unknown, b: unknown): boolean => a === b || plain(a) === plain(b);

/** Values as they can be kept: an object of plain JSON, not too large. Null when it isn't one. */
export function valuesOf(raw: unknown): Values | null {
  if (!isObject(raw)) return null;
  try {
    const text = JSON.stringify(raw);
    return text.length > MAX_VALUES ? null : (JSON.parse(text) as Values);
  } catch {
    return null;
  }
}
/** `set` over what there is. A value set to null is null, not gone: frames count on the names there are. */
export const mergeValues = (was: Values, set: Values): Values => ({ ...was, ...set });

const MOST_LINES = 40;
const cut = (s: string) => (s.length > 160 ? `${s.slice(0, 160)}…` : s);
const say = (v: unknown) => (v === undefined ? 'nothing' : cut(plain(v)));
/** What a list's items go by, when each has a name of its own. */
function namesOf(list: readonly unknown[]): string[] | null {
  const by = (key: string) => list.map((x) => (isObject(x) && (typeof x[key] === 'string' || typeof x[key] === 'number') ? String(x[key]) : null));
  for (const names of [by('id'), by('name'), list.map((x) => (typeof x === 'string' ? x : null))]) {
    if (names.length && names.every((n): n is string => n !== null) && new Set(names).size === names.length) return names;
  }
  return null;
}

/** What is different, a line each: `levels[2].gap: 140 → 96`, `shots: the order is now b, a, c`. */
export function valueLines(was: Values, now: Values): string[] {
  const out: string[] = [];
  const walk = (at: string, a: unknown, b: unknown) => {
    if (sameValue(a, b)) return;
    if (isObject(a) && isObject(b)) {
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) walk(at ? `${at}.${k}` : k, a[k], b[k]);
      return;
    }
    if (Array.isArray(a) && Array.isArray(b)) {
      const [had, has] = [namesOf(a), namesOf(b)];
      if (had && has) {
        const [gone, fresh] = [had.filter((n) => !has.includes(n)), has.filter((n) => !had.includes(n))];
        if (gone.length) out.push(`${at}: without ${gone.join(', ')}`);
        for (const n of fresh) out.push(`${at}: new, ${say(b[has.indexOf(n)])}`);
        const [stayed, stays] = [had.filter((n) => has.includes(n)), has.filter((n) => had.includes(n))];
        if (stayed.join('\n') !== stays.join('\n') || (fresh.length > 0 && has.at(-1) !== fresh.at(-1))) out.push(`${at}: the order is now ${cut(has.join(', '))}`);
        for (const n of stays) walk(`${at}[${n}]`, a[had.indexOf(n)], b[has.indexOf(n)]);
        return;
      }
      if (a.length === b.length) return a.forEach((x, i) => walk(`${at}[${i}]`, x, b[i]));
    }
    out.push(`${at}: ${say(a)} → ${say(b)}`);
  };
  walk('', was, now);
  return out.length > MOST_LINES ? [...out.slice(0, MOST_LINES), `and ${out.length - MOST_LINES} more`] : out;
}
