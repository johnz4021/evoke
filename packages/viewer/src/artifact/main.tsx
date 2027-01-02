// Evoke's page as an artifact: one flow, from the artifact's own database.
import { StrictMode, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/instrument-sans';
import '@xyflow/react/dist/style.css';
import '../styles.css';
import '../ux.css';
import './artifact.css';
import { DesignPage } from '../ux';
import { onReach, reachNow } from './api';

const SAID = {
  loading: 'Loading…',
  far: 'Its data can’t be reached yet. Still trying.',
  none: 'Sign in to Claude to see what is on this page.',
  empty: 'Nothing is drawn here yet. It appears as Claude draws it.',
};
const nothing = () => {};
function Page() {
  const reach = useSyncExternalStore(onReach, reachNow);
  if (reach === 'there') return <DesignPage mapId="main" onStopped={nothing} />;
  return <main className="home" role="status"><p className="muted lede">{SAID[reach]}</p></main>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><Page /></StrictMode>);
