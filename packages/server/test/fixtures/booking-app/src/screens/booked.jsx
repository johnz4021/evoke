import { useData } from '../data.js';

export function Booked() {
  const booking = useData('/api/booking');
  if (!booking) return null;
  return (
    <>
      <h1>You’re booked</h1>
      <p className="lede">{booking.service}, {booking.when}</p>
      <p>Bring clothes you don’t mind getting clay on.</p>
      <button className="quiet">Add to calendar</button>
    </>
  );
}
