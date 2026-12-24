import { next } from '../flow.js';
import { useData } from '../data.js';

export function Time() {
  const day = useData('/api/times');
  if (!day) return null;
  if (!day.times.length) return <NoTimes />;
  return (
    <>
      <h1>Pick a time</h1>
      <p className="lede">{day.name}</p>
      <div className="times">
        {day.times.map((t) => <button key={t} className="time" onClick={() => next('time')}>{t}</button>)}
      </div>
    </>
  );
}

function NoTimes() {
  return (
    <>
      <h1>Fully booked</h1>
      <p className="lede">Nothing is free this week. We open next week’s times on Friday.</p>
      <button>Tell me when there’s a time</button>
    </>
  );
}
