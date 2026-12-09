import { test } from 'node:test';
import assert from 'node:assert';
import { buildOrderInvoiceBuffer } from './orderInvoice.js';

const restaurant = {
  name: 'Test Cafe', legalName: 'Test Cafe LLP', address: '1 St', city: 'Mumbai', state: 'MH', pincode: '400001',
  gstin: '27AAAAA0000A1Z5', settings: { gstRatePercent: 5 },
};
const order = {
  orderNumber: 'ORD-0007', tokenNumber: 7, customerName: 'Asha', customerPhone: '9876543210',
  items: [
    { name: 'Latte', quantity: 2, price: 150 },
    { name: 'Croissant', quantity: 1, price: 120 },
  ],
  charges: [], total: 420, payment: { method: 'upi', status: 'paid' },
};

test('builds a non-empty PDF buffer for a single counter order', async () => {
  const buf = await buildOrderInvoiceBuffer(order, restaurant, 5);
  assert.ok(Buffer.isBuffer(buf));
  assert.ok(buf.length > 500); // a real PDF, not empty
  assert.equal(buf.subarray(0, 4).toString(), '%PDF');
});

test('tolerates a Mongoose-doc-like order (toObject) and missing gst', async () => {
  const doc = { ...order, toObject: () => order };
  const buf = await buildOrderInvoiceBuffer(doc, { name: 'X', settings: {} }, undefined);
  assert.ok(Buffer.isBuffer(buf) && buf.length > 300);
});
