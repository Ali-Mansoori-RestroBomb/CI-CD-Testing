/**
 * WhatsApp Baileys smoke test — link a real number + send a test message.
 *
 * Usage (from server/):
 *   MONGOMS_ARCH=arm64 node src/scripts/whatsapp-smoke.js <recipient_phone>
 *
 * - Uses an in-memory Mongo (no .env / real DB needed) — the linked session is
 *   ephemeral and disappears when you Ctrl+C.
 * - Prints a QR in the terminal. On your phone: WhatsApp → Settings → Linked
 *   Devices → Link a Device → scan it.
 * - Once connected, sends ONE test message to <recipient_phone> through the full
 *   gateway (anti-ban queue etc.), then prints the result.
 *
 * NOTE: this links a real number via the UNOFFICIAL Baileys protocol (against
 * WhatsApp ToS). For a smoke test that's low risk; prefer a spare/test number and
 * don't spam. This is the same core the app will use.
 */
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import qrcode from 'qrcode-terminal';
import { sessionManager } from '../services/whatsapp/sessionManager.js';
import { whatsappGateway } from '../services/whatsapp/gateway.js';

const to = process.argv[2];
if (!to) {
  console.error('Usage: MONGOMS_ARCH=arm64 node src/scripts/whatsapp-smoke.js <recipient_phone>');
  process.exit(1);
}

const KEY = 'smoke';
let sent = false;

const mongod = await MongoMemoryServer.create();
await mongoose.connect(mongod.getUri());
console.log('[smoke] in-memory Mongo up. Linking WhatsApp (in-process Baileys)…\n');

sessionManager.on('qr', ({ qr }) => {
  console.log('Scan this in WhatsApp → Linked Devices → Link a Device:\n');
  qrcode.generate(qr, { small: true });
  console.log('\n(waiting for you to scan…)');
});

sessionManager.on('status', async ({ status }) => {
  console.log('[smoke] status:', status);
  if (status === 'connected' && !sent) {
    sent = true;
    console.log(`[smoke] connected — sending a test message to ${to} (a short anti-ban delay applies)…`);
    const r = await whatsappGateway.whatsappSend({
      instanceKey: KEY,
      to,
      kind: 'text',
      payload: { text: 'RestroBomb WhatsApp smoke test OK (Baileys, in-process).' },
      requireOptIn: false, // smoke test: bypass the opt-in gate
      rng: () => 0, // minimise the jitter delay for the test (~8s)
    });
    console.log('[smoke] send result:', r);
    console.log('\n[smoke] Check the recipient phone. Ctrl+C to exit (session is discarded).');
  }
});

await sessionManager.link(KEY);
