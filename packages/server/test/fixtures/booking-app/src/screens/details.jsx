import { next } from '../flow.js';

export function Details() {
  return (
    <>
      <h1>Your details</h1>
      <form onSubmit={(e) => { e.preventDefault(); next('details'); }}>
        <label>Name<input name="name" placeholder="Ada Park" /></label>
        <label>Phone<input name="phone" placeholder="555 0100" /></label>
        <p className="small">We only call if something changes.</p>
        <button>Finish booking</button>
      </form>
    </>
  );
}
