import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateInvoicePdf } from './invoice.service.js';
import { pdfContainsText } from './_pdfTestUtil.js';

const fakeRestaurant = {
  name: 'X Cafe',
  legalName: 'X Pvt Ltd',
  address: 'A',
  city: 'C',
  state: 'S',
  pincode: '111111',
};
const fakeOrders = [{ items: [], total: 100, subtotal: 100 }];
const fakeBreakdown = {
  taxableValue: 100,
  cgstPercent: 2.5,
  sgstPercent: 2.5,
  cgstAmount: 2.5,
  sgstAmount: 2.5,
  totalTax: 5,
  grandTotal: 105,
};

// pdfContainsText is shared with controller-level tests via _pdfTestUtil.js.

test('invoice PDF without billing arg renders without GSTIN block (B2C default)', async () => {
  const buf = await generateInvoicePdf({
    restaurant: fakeRestaurant,
    table: { tableNumber: 1 },
    orders: fakeOrders,
    gstBreakdown: fakeBreakdown,
    invoiceNumber: 'INV-1',
    paymentInfo: { method: 'cash' },
  });
  assert.ok(Buffer.isBuffer(buf));
  assert.ok(buf.length > 100);
  assert.equal(pdfContainsText(buf, 'Customer GSTIN'), false);
});

test('invoice PDF with billing.isB2B renders Customer GSTIN + Legal Name block', async () => {
  const buf = await generateInvoicePdf({
    restaurant: fakeRestaurant,
    table: { tableNumber: 1 },
    orders: fakeOrders,
    gstBreakdown: fakeBreakdown,
    invoiceNumber: 'INV-2',
    paymentInfo: { method: 'cash' },
    billing: { gstin: '27AAAPL1234C1Z9', legalName: 'Acme Pvt Ltd', isB2B: true },
  });
  assert.ok(pdfContainsText(buf, '27AAAPL1234C1Z9'), 'GSTIN must appear in PDF');
  assert.ok(pdfContainsText(buf, 'Acme Pvt Ltd'), 'legal name must appear in PDF');
});

test('invoice PDF with billing but isB2B=false does NOT render GSTIN block', async () => {
  const buf = await generateInvoicePdf({
    restaurant: fakeRestaurant,
    table: { tableNumber: 1 },
    orders: fakeOrders,
    gstBreakdown: fakeBreakdown,
    invoiceNumber: 'INV-3',
    paymentInfo: { method: 'cash' },
    billing: { gstin: '27AAAPL1234C1Z9', legalName: 'Acme Pvt Ltd', isB2B: false },
  });
  assert.equal(pdfContainsText(buf, '27AAAPL1234C1Z9'), false);
});
