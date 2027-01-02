// What a drawing can be made in, and how large it is there. On its own, with nothing from Node, so a page can use it too.
export type FrameName = 'phone' | 'tablet' | 'browser' | 'window' | 'terminal' | 'plain';
/** What an app's screens are drawn in. `top` and `bottom`: what the system draws over them there, in the same pixels. */
export const FRAMES: Record<FrameName, { width: number; height: number; top: number; bottom: number }> = {
  phone: { width: 393, height: 852, top: 54, bottom: 34 },
  tablet: { width: 834, height: 1112, top: 28, bottom: 20 },
  browser: { width: 1280, height: 800, top: 0, bottom: 0 },
  window: { width: 1100, height: 720, top: 0, bottom: 0 },
  terminal: { width: 860, height: 520, top: 0, bottom: 0 },
  // Nothing people use an app in: only what is drawn, as large as it says it is.
  plain: { width: 560, height: 360, top: 0, bottom: 0 },
};
