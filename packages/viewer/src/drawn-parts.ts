// What on a drawing can be pointed at (drawn.tsx): each button, link, field and picture whole, each piece of text, and
// the larger parts around them that can be seen as one thing (a card, a bar: something with a background or an edge). What
// has no words of its own (a bar in a chart, a shape) is named by the drawing itself, with `data-part`.
import { bestMatch, type Rect } from './ux-look';

export type Part = { tag: string; text: string; x: number; y: number; w: number; h: number; /** Made up: the app fills it in. */ sample?: true };

/** Clicked, these are one thing, whatever they are made of. */
const WHOLE = 'button, a, label, select, textarea, input, img, svg, [role=button], [role=link], [role=tab], [role=switch], [role=checkbox]';
const ROLE: Record<string, string> = { button: 'button', link: 'a', tab: 'button', switch: 'button', checkbox: 'button' };
// Not only text: a list item has a `value` too, and it is a number.
const tidy = (s: unknown) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '');
/** What an element says: what is in it, or what stands for that in a field or a picture. */
const says = (el: Element) => tidy(el.getAttribute('data-part')) || tidy((el as HTMLInputElement).value) || tidy((el as HTMLInputElement).placeholder) || tidy(el.getAttribute('aria-label')) || tidy(el.getAttribute('alt')) || tidy(el.textContent);

/** Where something a reply names is on a drawing: the whole of what has those words (a button, not its label), or what a selector finds. */
export function findPart(doc: Document, what: string): Rect | null {
  const all = [...doc.body.querySelectorAll('*')].filter((e) => !e.closest('.ill-bar') && !['STYLE', 'TITLE', 'BR'].includes(e.tagName));
  let el: Element | null = all[bestMatch(all.map(says), what)] ?? null;
  if (!el) {
    try {
      el = doc.body.querySelector(what);
    } catch { /* words that aren't there, not a selector */ }
    // One the drawing named is that, and not the picture it is in.
  } else if (!tidy(el.getAttribute('data-part'))) el = el.closest(WHOLE) ?? el;
  if (!el) return null;
  const [r, page] = [el.getBoundingClientRect(), doc.body.getBoundingClientRect()];
  return r.width && r.height ? { x: r.x - page.x, y: r.y - page.y, w: r.width, h: r.height } : null;
}
const short = (s: string) => (s.length > 80 ? `${s.slice(0, 80)}…` : s);

export function partsOf(doc: Document): Part[] {
  const out: Part[] = [];
  const view = doc.defaultView;
  const page = doc.body.getBoundingClientRect();
  if (!view) return out;
  const add = (el: Element, tag: string, text: string) => {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || !text) return;
    out.push({ tag, text: short(text), x: r.x - page.x, y: r.y - page.y, w: r.width, h: r.height, ...(el.closest('[data-sample]') || el.querySelector('[data-sample]') ? { sample: true as const } : {}) });
  };
  /** Those named in there, which can be in each other. */
  const named = (el: Element) => { for (const c of el.querySelectorAll('[data-part]')) add(c, 'named', tidy(c.getAttribute('data-part'))); };
  const seen = (el: Element) => {
    const s = view.getComputedStyle(el);
    return (s.backgroundColor !== 'rgba(0, 0, 0, 0)' && s.backgroundColor !== 'transparent') || s.backgroundImage !== 'none' || s.boxShadow !== 'none' || (parseFloat(s.borderTopWidth) > 0 && parseFloat(s.borderLeftWidth) > 0);
  };
  const walk = (el: Element, depth: number) => {
    if (el.classList.contains('ill-bar')) return;
    if (el.hasAttribute('data-part')) {
      add(el, 'named', tidy(el.getAttribute('data-part')));
      if (el.closest('svg')) return named(el);
      for (const c of el.children) walk(c, depth + 1);
      return;
    }
    // A drawing made of named shapes is those, not one picture.
    if (el.tagName.toLowerCase() === 'svg' && el.querySelector('[data-part]')) return named(el);
    if (el.matches(WHOLE)) {
      const role = el.getAttribute('role') ?? '';
      const tag = ROLE[role] ?? (el.tagName.toLowerCase() === 'svg' ? 'img' : el.tagName.toLowerCase());
      const field = el as HTMLInputElement;
      const around = tidy(el.parentElement?.textContent);
      const says = tidy(field.value) || tidy(field.placeholder) || tidy(el.getAttribute('aria-label')) || tidy(el.getAttribute('alt')) || (el.tagName.toLowerCase() === 'svg' ? '' : tidy(el.textContent));
      // A label holds its field: both can be meant.
      if (tag === 'label' && el.querySelector('input, textarea, select')) for (const c of el.children) walk(c, depth + 1);
      return add(el, tag, says || (tag === 'img' ? 'an icon' : '') || (around ? `beside “${around.slice(0, 40)}”` : 'no words'));
    }
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && tidy(n.textContent));
    const text = tidy(el.textContent);
    if (own) {
      const tag = el.tagName.toLowerCase();
      return add(el, /^h[1-4]$/.test(tag) ? tag : 'text', text);
    }
    // The outermost one is the screen itself: that is what the box under it is for.
    if (depth > 1 && text && el.children.length > 0 && seen(el)) add(el, 'part', text.slice(0, 40));
    for (const c of el.children) walk(c, depth + 1);
  };
  for (const c of doc.body.children) walk(c, 1);
  return out;
}
