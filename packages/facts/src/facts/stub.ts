// Functions that are written but don't do their job yet: an empty body, one that only says it isn't implemented, or
// one that hands back a fixed value someone marked as temporary. Read from the code alone, never a model; the checker
// uses it so a map doesn't show a placeholder as working code.
import type { StubFact } from '../contracts/facts';

export type StubLang = 'js' | 'python' | 'go';

/** Words that say the code is temporary or fake: in a comment by the function, or in the name of what it returns. */
const MARKER = /\b(TODO|FIXME|XXX|HACK)\b|placeholder|\bstub|\bmock|\bfake|\bdummy|hard-?coded|for now\b|\btemporar|not (yet )?(implemented|wired|hooked|connected)/i;
/** What an error says when the function isn't written yet. */
const NOT_DONE = /not (yet )?implemented|unimplemented|\btodo\b|\bstub\b|placeholder|coming soon|not supported yet/i;
/** Words that say a function does nothing on purpose. */
const MEANT = /no-?op\b|intentional|deliberate|on purpose|nothing to do|does nothing|left empty|not needed|ignored?\b/i;

/**
 * Where the function sits. `inner`: a method or a function inside another (an empty one there is usually a hook or a
 * callback left empty on purpose). `contract`: a method of an interface-like class (Python's ABC or Protocol), whose
 * body is never meant to run.
 */
export type StubWhere = { inner?: boolean; contract?: boolean };

/** Names whose emptiness is the point. */
const MEANT_EMPTY = /^(constructor|__init__|__post_init__|__new__|__del__|__enter__|__exit__|init|setUp|tearDown|noop|no_?op|_noop|nop|dispose|close|cleanup|reset|unsubscribe|teardown|destroy|activate|deactivate)$/i;

/** Line comments and block comments out; strings stay. Close enough for telling an empty body from a real one. */
function withoutComments(text: string, lang: StubLang): string {
  if (lang === 'python') return text.replace(/(^|\s)#.*$/gm, '$1');
  return text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:"'`\\])\/\/.*$/gm, '$1');
}

/** The body's code with braces, a leading docstring and comments taken off, whitespace squashed. */
function codeOf(body: string, lang: StubLang): string {
  let code = withoutComments(body, lang).trim();
  if (lang === 'python') code = code.replace(/^[rbuRBU]{0,2}("""[\s\S]*?"""|'''[\s\S]*?'''|"[^"\n]*"|'[^'\n]*')\s*/, '');
  else if (code.startsWith('{') && code.endsWith('}')) code = code.slice(1, -1);
  else if (lang === 'js' && code) code = `return ${code}`; // an arrow function's expression body
  return code.replace(/\s+/g, ' ').replace(/;\s*$/, '').trim();
}

/** A value written out in full: numbers, strings, true/false/null, and lists or objects of them. */
function isLiteral(value: string): boolean {
  let v = value.replace(/("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`[^`$]*`)/g, '0');
  v = v.replace(/\b(true|false|null|undefined|None|True|False|nil)\b/g, '0');
  v = v.replace(/([{,]\s*)[A-Za-z_$][\w$]*\s*:/g, '$1'); // object keys
  if (!/\d/.test(v) && !/^[[{(]/.test(v.trim())) return false;
  return /^[\s\d.eE+\-[\]{}(),:]*$/.test(v) && v.trim() !== '';
}

/**
 * Whether a function is a placeholder, from its body text (comments included) and the text around it: the function
 * itself and the lines just above, where a `# TODO` usually sits. `body` is '' when the function has no body at all
 * (an overload, a declaration), which is not a placeholder.
 */
export function stubOf(name: string, body: string, around: string, lang: StubLang, where: StubWhere = {}): StubFact | null {
  const short = name.slice(name.lastIndexOf('.') + 1).replace(/~\d+$/, '');
  if (!body.trim() || short.startsWith('<') || MEANT_EMPTY.test(short) || where.contract) return null;
  if (/@(abc\.)?abstract|@overload|@(typing\.)?override|\babstract\b/.test(around)) return null;
  const code = codeOf(body, lang);
  const marker = MARKER.exec(withoutCode(around, lang))?.[0];
  if (code === '' || code === 'return' || (lang === 'python' && (code === 'pass' || code === '...'))) {
    // Said to do nothing on purpose; or, outside Python (where `pass` is how a stub is written), an empty method or
    // inner function with no word that it's temporary: a hook left empty, a callback that ignores what it's given.
    if (MEANT.test(around)) return null;
    if (lang !== 'python' && where.inner && !marker) return null;
    return marker ? { why: 'empty', marker } : { why: 'empty' };
  }
  // From here on the body must be one statement: whatever follows a return or a raise makes the value not a literal.
  if (lang === 'python' && /^raise NotImplementedError\b/.test(code)) return { why: 'not-implemented' };
  const thrown = /^(?:throw new \w*Error|raise \w+|panic)\s*\(\s*(.*)\)$/.exec(code);
  if (thrown && NOT_DONE.test(thrown[1]!)) return { why: 'not-implemented' };
  const returned = /^return (?:await )?(.+)$/.exec(code)?.[1]?.trim();
  if (!returned) return null;
  if (/^[\w$.]+$/.test(returned) && /mock|fake|dummy|sample|placeholder|stub/i.test(returned)) return { why: 'fixed-value', marker: returned };
  if (marker && isLiteral(returned)) return { why: 'fixed-value', marker };
  return null;
}

/** Only the comments of a piece of code, where a marker counts: `mock` in a variable name isn't one. */
function withoutCode(text: string, lang: StubLang): string {
  const out: string[] = [];
  const re = lang === 'python' ? /#(.*)$/gm : /\/\/(.*)$|\/\*([\s\S]*?)\*\//gm;
  for (const m of text.matchAll(re)) out.push(m[1] ?? m[2] ?? '');
  return out.join('\n');
}

/** A function's text and the comment lines right above it (up to three), where a note about it usually sits. */
export function aroundOf(source: string, start: number, end: number): string {
  let from = start - (start - (source.lastIndexOf('\n', start - 1) + 1)); // start of the function's first line
  for (let i = 0; i < 3 && from > 0; i++) {
    const prev = source.lastIndexOf('\n', from - 2) + 1;
    if (!/^\s*(\/\/|#|\/\*|\*|@)/.test(source.slice(prev, from - 1))) break;
    from = prev;
  }
  return source.slice(from, end);
}
