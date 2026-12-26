// Where the canvas looks on a design page: what the links in a reply name (a screen, or something on it), what that is on
// a drawing, and the view that shows it. Only the agent's own links decide it; nothing here guesses what a reply is about.

/** What a link in a reply names: a screen, or (`part`) something on it, by its words or a selector into its drawing. */
export type Look = { id: string; part: string | null };
export type Rect = { x: number; y: number; w: number; h: number };

/** The links to screens in a reply, in the order they are written, each once. */
export function looksIn(text: string): Look[] {
  const out: Look[] = [];
  for (const m of text.matchAll(/\]\(box:([^)\s]+)(?:\s+["“]([^"”]*)["”])?\)/g)) {
    const look = { id: m[1]!, part: m[2]?.trim() || null };
    if (!out.some((l) => l.id === look.id && l.part === look.part)) out.push(look);
  }
  return out;
}

const plain = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase().replace(/[“”]/g, '"').replace(/[‘’]/g, '\'');
/** Which of these says the words: the one that says just that, else the one that says the least more. -1: none. */
export function bestMatch(texts: readonly string[], words: string): number {
  const want = plain(words);
  if (!want) return -1;
  let best = -1;
  let least = Infinity;
  texts.forEach((t, i) => {
    const has = plain(t);
    // Among equals the later one is the innermost: elements come before what is in them.
    if (has.includes(want) && has.length <= least && !(has.length === least && !texts[best]?.includes(t))) [best, least] = [i, has.length];
  });
  return best;
}

/** How far down a drawing is moved in a place that shows only its top, so that something further down can be seen. */
export function shiftFor(part: Rect | null, height: number, full: number): number {
  if (!part || part.y + part.h <= height) return 0;
  return Math.max(0, Math.min(full - height, part.y - Math.max(0, (height - part.h) / 2)));
}

/** Kept clear around what is looked at. */
const CLEAR = 56;
/**
 * The view that shows these screens: one close up (closer still on a part of it, at most at the app's own size), several
 * together with what joins them. Null when they are too far apart to be read together (`least`).
 */
export function viewFor(o: { boxes: readonly Rect[]; part: Rect | null; room: { w: number; h: number }; most: number; least: number }): { x: number; y: number; zoom: number } | null {
  if (!o.boxes.length) return null;
  const [x, y] = [Math.min(...o.boxes.map((b) => b.x)), Math.min(...o.boxes.map((b) => b.y))];
  const all = { x, y, w: Math.max(...o.boxes.map((b) => b.x + b.w)) - x, h: Math.max(...o.boxes.map((b) => b.y + b.h)) - y };
  const [w, h] = [o.room.w - 2 * CLEAR, o.room.h - 2 * CLEAR];
  const fit = Math.min(w / all.w, h / all.h, o.most);
  if (o.boxes.length > 1 && fit < o.least) return null;
  const zoom = o.part ? Math.max(fit, Math.min(o.most, w / all.w, h / o.part.h)) : fit;
  const at = o.part ?? all;
  // In the middle, unless that would leave the room beside the screen empty while the screen runs off the other side.
  const place = (mid: number, from: number, size: number, room: number) => {
    if (size * zoom <= room - 2 * CLEAR) return (room - size * zoom) / 2 - from * zoom;
    return Math.min(CLEAR - from * zoom, Math.max(room - CLEAR - (from + size) * zoom, room / 2 - mid * zoom));
  };
  return { x: place(at.x + at.w / 2, all.x, all.w, o.room.w), y: place(at.y + at.h / 2, all.y, all.h, o.room.h), zoom };
}
