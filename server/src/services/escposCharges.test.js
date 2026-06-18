// server/src/services/escposCharges.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildEscPosSessionInvoice } from './printer.service.js';

describe('escpos charges', () => {
  const args = {
    restaurant: { name: 'Cafe', settings: { currency: '₹', billLayout: { showCharges: true, showRoundOff: true } } },
    table: { tableNumber: 1 }, orders: [{ orderNumber: 'O1', items: [{ name: 'Tea', quantity: 1, price: 100 }] }],
    gstBreakdown: { taxableValue: 110, cgstPercent: 2.5, sgstPercent: 2.5, cgstAmount: 2.75, sgstAmount: 2.75, totalTax: 5.5, grandTotal: 116 },
    billSummary: { rawSubtotal: 100, charges: [{ name: 'Container', amount: 10 }], chargesTotal: 10, roundOff: 0.5 },
    invoiceNumber: '000001',
  };
  test('includes the charge line', () => {
    const buf = buildEscPosSessionInvoice(args);
    assert.ok(buf.toString('utf8').includes('Container'));
  });
  test('omits charge when showCharges false', () => {
    const buf = buildEscPosSessionInvoice({ ...args, restaurant: { ...args.restaurant, settings: { currency: '₹', billLayout: { showCharges: false } } } });
    assert.equal(buf.toString('utf8').includes('Container'), false);
  });
});
