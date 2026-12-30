// Pictures of drawings, for the agent that made them: what it wrote is HTML, and what overlaps, is cut off or looks flat
// only shows once that is rendered. Taken with the Chrome already on this machine, of the very page the person sees
// (server.ts serves it, with rules under which nothing in it can run).
import { FRAMES, type FrameKind } from '@evoke/core';
import { findChrome, openChrome } from './chrome';

/** What the agent asks to see, resolved: each drawing by the name it is served under. */
export type ToSee = { name: string; v: string; frame: FrameKind };
export type Looked = { problem: string } | { pictures: { name: string; png: string }[]; /** Asked for, and not pictured: too many at once. */ left: string[] };

/** The most drawings pictured in one go, and the tallest a picture gets. */
export const MOST_SEEN = 8;
const TALLEST = 2000;

export async function pictureDrawings(all: readonly ToSee[], address: (v: string) => string): Promise<Looked> {
  if (!findChrome()) return { problem: 'There is no Chrome, Edge or Brave on this computer to picture drawings with. Carry on without.' };
  const some = all.slice(0, MOST_SEEN);
  const first = FRAMES[some[0]!.frame];
  const chrome = await openChrome({ width: first.width, height: first.height });
  try {
    const pictures: { name: string; png: string }[] = [];
    for (const s of some) {
      const { width, height } = FRAMES[s.frame];
      const tab = await chrome.tab();
      await chrome.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, tab);
      await chrome.send('Page.setLifecycleEventsEnabled', { enabled: true }, tab);
      // Quiet once its pictures and fonts are in; a drawing asks for nothing else.
      const settled = new Promise<void>((resolve) => {
        const late = setTimeout(resolve, 5000);
        let loader: unknown;
        chrome.on(tab, (method, p) => {
          if (method !== 'Page.lifecycleEvent') return;
          if (p.name === 'init') loader = p.loaderId;
          if (p.name === 'networkIdle' && p.loaderId === loader) { clearTimeout(late); resolve(); }
        });
      });
      const went = (await chrome.send('Page.navigate', { url: address(s.v) }, tab)) as { errorText?: string };
      if (went.errorText) throw new Error(`The drawing couldn't be opened (${went.errorText}).`);
      await settled;
      const size = (await chrome.send('Page.getLayoutMetrics', {}, tab)) as { cssContentSize?: { height?: number } };
      const tall = Math.min(TALLEST, Math.max(height, Math.ceil(size.cssContentSize?.height ?? height)));
      const shot = (await chrome.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: tall, scale: 1 } }, tab)) as { data: string };
      pictures.push({ name: s.name, png: shot.data });
    }
    return { pictures, left: all.slice(MOST_SEEN).map((s) => s.name) };
  } finally {
    chrome.close();
  }
}
