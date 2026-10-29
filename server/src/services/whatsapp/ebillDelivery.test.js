import { test, beforeEach } from 'node:test';
import assert from 'node:assert';
import { sendEbillWhatsApp, __setGatewaySend, __setSafeModeCheck, __setUploadInvoice } from './ebillDelivery.js';

let calls;
let uploadCalls;
beforeEach(() => {
  calls = [];
  uploadCalls = [];
  __setGatewaySend(async (a) => { calls.push(a); return { status: 'sent' }; });
  __setSafeModeCheck(async () => false); // default: warmed number → link-based text
  __setUploadInvoice(async (a) => { uploadCalls.push(a); return 'https://cdn.example.com/invoices/r1/abc123.pdf'; });
});
const restaurant = { _id: 'r1', name: 'Cafe X', settings: { whatsapp: { ebillEnabled: true } } };

test('uploads the PDF and sends a text message with the link, using the default wording', async () => {
  const buf = Buffer.from('%PDF-1.4');
  await sendEbillWhatsApp({ restaurant, customerPhone: '9876543210', pdfBuffer: buf, invoiceNumber: 'INV-1' });
  assert.equal(uploadCalls[0].restaurantId, 'r1');
  assert.equal(uploadCalls[0].pdfBuffer, buf);
  assert.equal(calls[0].instanceKey, 'restaurant_r1');
  assert.equal(calls[0].kind, 'text');
  assert.match(calls[0].payload.text, /INV-1/);
  assert.match(calls[0].payload.text, /Cafe X/);
  assert.match(calls[0].payload.text, /https:\/\/cdn\.example\.com\/invoices\/r1\/abc123\.pdf/);
});

test('substitutes a custom ebillMessageTemplate with {name}/{invoiceNumber}/{total}/{link}', async () => {
  const r = { ...restaurant, settings: { whatsapp: {
    ebillEnabled: true,
    ebillMessageTemplate: 'Hi from {name}! Bill {invoiceNumber} — pay ₹{total}. Invoice: {link}',
  } } };
  await sendEbillWhatsApp({ restaurant: r, customerPhone: '9876543210', pdfBuffer: Buffer.from('%PDF'), invoiceNumber: 'INV-3', total: 450 });
  assert.equal(
    calls[0].payload.text,
    'Hi from Cafe X! Bill INV-3 — pay ₹450. Invoice: https://cdn.example.com/invoices/r1/abc123.pdf',
  );
});

test('falls back to sending the PDF as a native document when object storage is not configured', async () => {
  __setUploadInvoice(async () => null);
  const buf = Buffer.from('%PDF-1.4');
  await sendEbillWhatsApp({ restaurant, customerPhone: '9876543210', pdfBuffer: buf, invoiceNumber: 'INV-4' });
  assert.equal(calls[0].kind, 'document');
  assert.equal(calls[0].payload.buffer, buf);
  assert.match(calls[0].payload.caption, /INV-4/);
});

test('safe mode sends a TEXT bill (with total) using the default wording — no link, no upload attempted', async () => {
  __setSafeModeCheck(async () => true);
  await sendEbillWhatsApp({ restaurant, customerPhone: '9876543210', pdfBuffer: Buffer.from('%PDF'), invoiceNumber: 'INV-2', total: 450 });
  assert.equal(calls[0].kind, 'text');
  assert.match(calls[0].payload.text, /INV-2/);
  assert.match(calls[0].payload.text, /₹450/);
  assert.equal(uploadCalls.length, 0, 'safe mode should not upload a PDF — the number is still warming up');
});

test('safe mode substitutes a custom ebillSafeModeTemplate', async () => {
  __setSafeModeCheck(async () => true);
  const r = { ...restaurant, settings: { whatsapp: {
    ebillEnabled: true,
    ebillSafeModeTemplate: '{name} says thanks — bill {invoiceNumber}, ₹{total}.',
  } } };
  await sendEbillWhatsApp({ restaurant: r, customerPhone: '9876543210', pdfBuffer: Buffer.from('%PDF'), invoiceNumber: 'INV-5', total: 200 });
  assert.equal(calls[0].payload.text, 'Cafe X says thanks — bill INV-5, ₹200.');
});

test('skips when ebill disabled', async () => {
  const r = await sendEbillWhatsApp({ restaurant: { _id: 'r1', settings: { whatsapp: { ebillEnabled: false } } }, customerPhone: '9', pdfBuffer: Buffer.from('x'), invoiceNumber: 'i' });
  assert.equal(r.status, 'blocked'); assert.equal(calls.length, 0);
});

test('skips when no customer phone', async () => {
  const r = await sendEbillWhatsApp({ restaurant, customerPhone: '', pdfBuffer: Buffer.from('x'), invoiceNumber: 'i' });
  assert.equal(r.reason, 'no_phone'); assert.equal(calls.length, 0);
});

test('every send path lets a bill through quiet hours (product owner: e-bills pass quiet hours)', async () => {
  // link text
  await sendEbillWhatsApp({ restaurant, customerPhone: '9876543210', pdfBuffer: Buffer.from('%PDF'), invoiceNumber: 'A' });
  // native document (no object storage)
  __setUploadInvoice(async () => null);
  await sendEbillWhatsApp({ restaurant, customerPhone: '9876543210', pdfBuffer: Buffer.from('%PDF'), invoiceNumber: 'B' });
  // safe-mode text
  __setSafeModeCheck(async () => true);
  await sendEbillWhatsApp({ restaurant, customerPhone: '9876543210', pdfBuffer: Buffer.from('%PDF'), invoiceNumber: 'C', total: 1 });
  assert.deepEqual(calls.map((c) => c.kind), ['text', 'document', 'text']);
  for (const c of calls) assert.equal(c.allowQuietHours, true);
  // consent is still the gateway's to check: no opt-in bypass is asked for
  for (const c of calls) assert.equal(c.requireOptIn, undefined);
});
