// What a drawing with a script and the page around it say to each other (frame.ts in the drawing, drawn.tsx on the page).
import type { Part } from './drawn-parts';
import type { Rect } from './ux-look';

export type Values = Record<string, unknown>;
export type ToFrame =
  | { type: 'values'; values: Values }
  /** What to say the place of, each time it moves. */
  | { type: 'marks'; on: string[]; hint: string | null }
  /** Whether to say everything that can be pointed at. */
  | { type: 'parts'; on: boolean };
export type FromFrame =
  /** It is there, and waits for its values. */
  | { type: 'hello' }
  /** Its script ran. */
  | { type: 'ready'; height: number }
  | { type: 'size'; height: number; found: Rect[]; parts?: Part[] }
  /** `byHand`: they have done something in it, so it is theirs, and not only the script getting itself ready. */
  | { type: 'set'; values: Values; byHand: boolean }
  | { type: 'tell'; text: string }
  | { type: 'error'; message: string }
  | { type: 'wheel'; dx: number; dy: number; x: number; y: number; pinch: boolean }
  | { type: 'escape' };

/** What a drawing with a script is called (the server's drawings.ts). */
export const isLive = (v: string) => v.startsWith('live-');
