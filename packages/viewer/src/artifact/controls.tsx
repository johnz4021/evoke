// In place of what only makes sense with Evoke running on their computer: the menu of the project's flows (ux-menu.tsx),
// and the button that stops it (stop.tsx). The page is one flow, and claude.ai's own Share button stands there.
import { createElement } from 'react';

export function FlowMenu({ title }: { mapId: string; title: string }) {
  return <strong className="ux-title">{title}</strong>;
}
export function StopButton(_: { busy: boolean; agentName?: string; onStopped: () => void; onError: (message: string) => void }) {
  return createElement('claude-share', { class: 'ux-share' });
}
export const Stopped = () => null;
