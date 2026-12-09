/**
 * WhatsApp e-bill smoke test — link a real number + send a real PDF bill as a
 * WhatsApp DOCUMENT (the exact send path markBillDone uses for e-bill).
 *
 * Usage (from server/):
 *   MONGOMS_ARCH=arm64 node src/scripts/whatsapp-ebill-smoke.js <recipient_phone>
 *
 * Boots in-memory Mongo (no .env needed). Prints a QR — scan on your phone
 * (WhatsApp → Linked Devices → Link a Device). Once connected, it generates a
 * one-page sample bill PDF and sends it to <recipient_phone> as a document.
 * Ctrl+C to exit (ephemeral session).
 *
 * Same caveat as the text smoke: this links a real number via the unofficial
 * Baileys protocol — use a spare/test number, don't spam.
 */
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import qrcode from 'qrcode-terminal';
import PDFDocument from 'pdfkit';
import { sessionManager } from '../services/whatsapp/sessionManager.js';
import { whatsappGateway } from '../services/whatsapp/gateway.js';

const to = process.argv[2];
if (!to) {
  console.error('Usage: MONGOMS_ARCH=arm64 node src/scripts/whatsapp-ebill-smoke.js <recipient_phone>');
  process.exit(1);
}

const KEY = 'ebill-smoke';
let sent = false;

function makeBillPdf() {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.fontSize(18).text('Test Cafe', { align: 'center' });
    doc.fontSize(10).text('Bill ref: TEST-001', { align: 'center' });
    doc.moveDown().fontSize(11);
    doc.text('Paneer Tikka        x1        Rs. 220');
    doc.text('Masala Chai         x2        Rs.  60');
    doc.moveDown().fontSize(13).text('Total: Rs. 280');
    doc.moveDown(2).fontSize(9).text('Thank you! Sent via RestroBomb WhatsApp e-bill (in-process Baileys).');
    doc.end();
  });
}

const mongod = await MongoMemoryServer.create();
await mongoose.connect(mongod.getUri());
console.log('[ebill-smoke] in-memory Mongo up. Linking WhatsApp…\n');

sessionManager.on('qr', ({ qr }) => {
  console.log('Scan this in WhatsApp → Linked Devices → Link a Device:\n');
  qrcode.generate(qr, { small: true });
  console.log('\n(waiting for you to scan…)');
});

sessionManager.on('status', async ({ status }) => {
  console.log('[ebill-smoke] status:', status);
  if (status === 'connected' && !sent) {
    sent = true;
    console.log('[ebill-smoke] connected — generating sample bill PDF…');
    const pdf = await makeBillPdf();
    console.log(`[ebill-smoke] sending PDF (${pdf.length} bytes) to ${to} as a document (short anti-ban delay)…`);
    const r = await whatsappGateway.whatsappSend({
      instanceKey: KEY,
      to,
      kind: 'document',
      payload: { buffer: pdf, fileName: 'bill-TEST-001.pdf', caption: 'Your bill TEST-001 from Test Cafe' },
      requireOptIn: false,
      rng: () => 0,
    });
    console.log('[ebill-smoke] send result:', r);
    console.log('\n[ebill-smoke] Check the recipient phone for a PDF. Ctrl+C to exit.');
  }
});

await sessionManager.link(KEY);
