// A real screen of the app, where it was run: its picture, as the checker confirmed it.
import { screenUrl } from './api';
import type { CheckReport, ScreenShow } from './types';

export type Shot = Extract<ScreenShow, { kind: 'capture' }>;

/** The picture of a screen, if it has one. */
export function screenOf(report: CheckReport | null, id: string): Shot | null {
  const c = report?.screens?.[id];
  return c?.status === 'confirmed' && c.show?.kind === 'capture' ? c.show : null;
}

/** That picture on the screen's card in the flow. */
export function ScreenThumb({ show, name }: { show: Shot; name: string }) {
  return <div className="thumb thumb-shot"><img src={screenUrl(show.capture)} alt={`The screen “${name}”`} loading="lazy" /></div>;
}
