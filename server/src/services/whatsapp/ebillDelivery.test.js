import { test, beforeEach } from 'node:test';
import assert from 'node:assert';
import { sendEbillWhatsApp, __setGatewaySend, __setSafeModeCheck } from './ebillDelivery.js';

let calls;
beforeEach(() => {
  calls = [];
  __setGatewaySend(async (a) => { calls.push(a); return { status: 'sent' }; });
  __setSafeModeCheck(async () => false); // default: warmed number → PDF
});
const restaurant = { _id: 'r1', name: 'Cafe X', settings: { whatsapp: { ebillEnabled: true } } };

test('sends the PDF as a document from the restaurant instance', async () => {
  const buf = Buffer.from('%PDF-1.4');
  await sendEbillWhatsApp({ restaurant, customerPhone: '9876543210', pdfBuffer: buf, invoiceNumber: 'INV-1' });
  assert.equal(calls[0].instanceKey, 'restaurant_r1');
  assert.equal(calls[0].kind, 'document');
  assert.equal(calls[0].payload.buffer, buf);
  assert.match(calls[0].payload.caption, /INV-1/);
});

test('safe mode sends a TEXT bill (with total) instead of the PDF document', async () => {
  __setSafeModeCheck(async () => true);
  await sendEbillWhatsApp({ restaurant, customerPhone: '9876543210', pdfBuffer: Buffer.from('%PDF'), invoiceNumber: 'INV-2', total: 450 });
  assert.equal(calls[0].kind, 'text');
  assert.match(calls[0].payload.text, /INV-2/);
  assert.match(calls[0].payload.text, /₹450/);
});

test('skips when ebill disabled', async () => {
  const r = await sendEbillWhatsApp({ restaurant: { _id: 'r1', settings: { whatsapp: { ebillEnabled: false } } }, customerPhone: '9', pdfBuffer: Buffer.from('x'), invoiceNumber: 'i' });
  assert.equal(r.status, 'blocked'); assert.equal(calls.length, 0);
});

test('skips when no customer phone', async () => {
  const r = await sendEbillWhatsApp({ restaurant, customerPhone: '', pdfBuffer: Buffer.from('x'), invoiceNumber: 'i' });
  assert.equal(r.reason, 'no_phone'); assert.equal(calls.length, 0);
});
