// server/src/services/invoice.charges.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { generateInvoicePdf } from './invoice.service.js';
import { pdfContainsText } from './_pdfTestUtil.js';

describe('invoice charges rendering', () => {
  const base = {
    restaurant: { name: 'Cafe', state: 'MH', settings: { billLayout: { showCharges: true, showRoundOff: true } } },
    table: { tableNumber: 1 }, orders: [{ orderNumber: 'O1', items: [{ name: 'Tea', quantity: 1, price: 100 }] }],
    gstBreakdown: { taxableValue: 110, cgstPercent: 2.5, sgstPercent: 2.5, cgstAmount: 2.75, sgstAmount: 2.75, totalTax: 5.5, grandTotal: 116 },
    invoiceNumber: '000001',
    billSummary: { rawSubtotal: 100, offerDiscountTotal: 0, manualDiscountAmount: 0, charges: [{ name: 'Container', amount: 10 }], chargesTotal: 10, roundOff: 0.5 },
  };

  test('renders the charge line + round-off when billLayout allows', async () => {
    const buf = await generateInvoicePdf(base);
    assert.ok(await pdfContainsText(buf, 'Container'));
    assert.ok(await pdfContainsText(buf, 'Round'));
  });
  test('hides charges when showCharges false', async () => {
    const hidden = { ...base, restaurant: { ...base.restaurant, settings: { billLayout: { showCharges: false } } } };
    const buf = await generateInvoicePdf(hidden);
    assert.equal(await pdfContainsText(buf, 'Container'), false);
  });
});
