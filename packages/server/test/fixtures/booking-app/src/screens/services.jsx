import { next } from '../flow.js';
import { useData } from '../data.js';

export function Services() {
  const services = useData('/api/services');
  if (!services) return null;
  return (
    <>
      <h1>What would you like to book?</h1>
      <ul className="services">
        {services.map((s) => (
          <li key={s.id}>
            <div><h2>{s.name}</h2><p>{s.minutes} minutes · ${s.price}</p></div>
            <button onClick={() => next('services')}>Book</button>
          </li>
        ))}
      </ul>
    </>
  );
}
