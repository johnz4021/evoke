// Preview a flow without calling Claude: a copy of a small booking app (test/fixtures/booking-app), really run
// and really pictured (it needs Chrome), with a stand-in for Claude that really changes its files.
//   npm run preview   (PREVIEW_EMPTY=1: a project with nothing in it yet, on the start page; its stand-in knows "invite a friend")
//                        (then open the printed link; open a screen and say: this feels cold; or click a button and say: make this say Reserve)
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../src/server';
import { bookingAgent, copyBooking, removeBooking } from '../test/booking';

const empty = !!process.env.PREVIEW_EMPTY;
const root = empty ? mkdtempSync(join(tmpdir(), 'illuminate-empty-')) : copyBooking(true);
const cleanUp = () => removeBooking(root);
const server = await startServer({ root, port: Number(process.env.PORT ?? 4319), agent: bookingAgent(root, { pause: 700 }), agentEdits: true, onStop: () => { cleanUp(); process.exit(0); } });
const id = empty ? undefined : server.startFlow('Booking a class');
console.log(`\nilluminate-ux preview (scripted Claude, no model calls) on ${empty ? 'an empty project' : 'a copy of a booking app'} in ${root}:\n\n  ${server.pageUrl(id)}\n`);
const stop = () => void server.close().then(() => { cleanUp(); process.exit(0); });
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
