// What a version of the flow has besides its frames and arrows: the values its frames share, and where they stand when they
// were put somewhere. The agent draws a version with both; what the person sets in a frame, or drags to another place, makes
// one of theirs. What they changed is worked out here, so it is told exactly and nobody has to say it.
import { sameValue, valueLines, type Values } from '@evoke/core';
import type { Size } from './drawings';

export type At = Record<string, { x: number; y: number }>;
export type Board = { values?: Values; at?: At };

/** The board with nothing in it that isn't there: no names of frames that are gone, and nothing empty. */
export function tidyBoard(b: Board, there: ReadonlySet<string>): Board | undefined {
  const at = Object.entries(b.at ?? {}).filter(([id]) => there.has(id));
  const out: Board = { ...(b.values && Object.keys(b.values).length ? { values: b.values } : {}), ...(at.length ? { at: Object.fromEntries(at) } : {}) };
  return Object.keys(out).length ? out : undefined;
}

/** What the person changed on it, a line each. */
export function boardLines(was: Board | undefined, now: Board | undefined, nameOf: (id: string) => string): string[] {
  const moved = Object.entries(now?.at ?? {}).filter(([id, p]) => !sameValue(p, was?.at?.[id]));
  return [
    ...valueLines(was?.values ?? {}, now?.values ?? {}).map((l) => `Set ${l}`),
    ...(moved.length ? [`Put ${moved.map(([id]) => `"${nameOf(id)}"`).join(', ')} somewhere else on the canvas`] : []),
  ];
}

/** How large a frame is on the canvas, its name under it: as the page draws it (`cardFor` in viewer/src/ux-layout.ts). */
const WIDE = { phone: 216, tablet: 270, browser: 320, window: 320, terminal: 320 } as const;
export function cardOf(s: Size): { w: number; h: number } {
  const w = s.frame === 'plain' ? s.width + 3 : WIDE[s.frame];
  return { w, h: Math.round(((w - 3) * s.height) / s.width) + 48 };
}

/** Frames that were put on top of each other. */
export function overlaps(at: At, sizes: ReadonlyMap<string, Size>): [string, string][] {
  const boxes = Object.entries(at).flatMap(([id, p]) => { const s = sizes.get(id); return s ? [{ id, ...p, ...cardOf(s) }] : []; });
  return boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).map((b) => [a.id, b.id] as [string, string]));
}
