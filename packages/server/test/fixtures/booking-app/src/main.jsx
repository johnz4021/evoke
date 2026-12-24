import { createRoot } from 'react-dom/client';
import './app.css';
import { Services } from './screens/services.jsx';
import { Time } from './screens/time.jsx';
import { Details } from './screens/details.jsx';
import { Booked } from './screens/booked.jsx';

const SCREENS = {
  services: Services,
  time: Time,
  details: Details,
  booked: Booked,
};

const step = location.pathname.split('/')[1] || 'services';
const Screen = SCREENS[step] ?? Services;

createRoot(document.getElementById('root')).render(
  <>
    <header className="bar"><span className="logo">Fern Street Studio</span><nav><a href="/services">Book</a><a href="/hours">Hours</a></nav></header>
    <main><Screen /></main>
  </>,
);
