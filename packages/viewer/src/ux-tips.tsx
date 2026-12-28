// One line at the foot of the flow saying what a click, Shift and + do there: nobody finds picking several screens by
// themselves. It stays until they have done that once, or closed it, and then never comes back in this browser.
import { useEffect, useState } from 'react';

const KEY = 'illuminate-ux-tips';
// localStorage can be missing or refuse (private mode): then it is there again on a later visit.
const seen = (): boolean => {
  try { return localStorage.getItem(KEY) === 'done'; } catch { return false; }
};

export function Tips({ done, away }: { /** They have picked screens. */ done: boolean; /** Out of the way for now. */ away: boolean }) {
  const [gone, setGone] = useState(seen);
  const close = () => {
    try { localStorage.setItem(KEY, 'done'); } catch { /* shown again next time */ }
    setGone(true);
  };
  useEffect(() => { if (done && !gone) close(); }, [done, gone]);
  if (gone || away) return null;
  return <p className="ux-tips" role="note"><span>Click a screen to open it · Shift-click to pick several · + to say something there</span><button aria-label="Close" title="Close" onClick={close}>×</button></p>;
}
