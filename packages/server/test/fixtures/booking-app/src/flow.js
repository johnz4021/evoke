// The steps of a booking, in order.
export const STEPS = [
  'services',
  'time',
  'details',
  'booked',
];

export function next(step) {
  const to = STEPS[STEPS.indexOf(step) + 1];
  location.assign(`/${to}${location.search}`);
}
