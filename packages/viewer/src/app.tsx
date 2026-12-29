// The pages: where work on a flow starts, and a flow. Moving between them doesn't reload the page.
import { useCallback, useState } from 'react';
import { token } from './api';
import { DesignPage } from './ux';
import { Start } from './ux-start';
import { usePath } from './nav';
import { Stopped } from './stop';

export function App() {
  if (!token) {
    return (
      <main className="home">
        <h1>Open illuminate from its link</h1>
        <p className="muted lede">Use the link illuminate printed in your terminal (it ends in <code>?t=…</code>).</p>
      </main>
    );
  }
  return <Pages />;
}

function Pages() {
  const [stopped, setStopped] = useState(false);
  // Stopping closes the tab. Browsers only let a page close itself in some cases (a tab with one page of history), so
  // when that's refused the tab says illuminate stopped instead.
  const onStopped = useCallback(() => {
    window.close();
    setStopped(true);
  }, []);
  const path = usePath();
  if (stopped) return <Stopped />;
  const flow = /^\/ux\/([a-z0-9-]{1,80})\/?$/.exec(path);
  return flow ? <DesignPage key={flow[1]} mapId={flow[1]!} onStopped={onStopped} /> : <Start onStopped={onStopped} />;
}
