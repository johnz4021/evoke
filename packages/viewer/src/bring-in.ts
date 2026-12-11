// What the page asks when changes proposed on related maps are brought in (incoming.tsx): a question like any other.
import type { MapMeta } from './types';

/** What the page asks for when they bring the changes in. */
export function bringInQuestion(incoming: NonNullable<MapMeta['incoming']>): string {
  const titles = [...new Set(incoming.map((c) => c.title))];
  const what = incoming.length === 1 ? 'the change' : 'the changes';
  return titles.length === 1 ? `Bring in ${what} proposed on "${titles[0]}"` : `Bring in ${what} proposed on the related maps`;
}
