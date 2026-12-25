// Preview the design page without calling Claude: a copy of a small booking app (test/fixtures/booking-app), really run
// and really pictured (it needs Chrome), with a stand-in for Claude that really changes its files.
//   npm run preview:ux   (then open the printed link; open a screen and say: this feels cold; or click a button and say: make this say Reserve)
import { startServer } from '../src/server';
import { bookingAgent, copyBooking, removeBooking } from '../test/booking';

const root = copyBooking(true);
const cleanUp = () => removeBooking(root);
const server = await startServer({ root, port: Number(process.env.PORT ?? 4319), agent: bookingAgent(root, { pause: 700 }), agentEdits: true, onStop: () => { cleanUp(); process.exit(0); } });
const id = server.startMap('Booking a class', { ux: true });
console.log(`\nilluminate design page preview (scripted Claude, no model calls) on a copy of a booking app in ${root}:\n\n  ${server.pageUrl(id)}\n`);
const stop = () => void server.close().then(() => { cleanUp(); process.exit(0); });
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
