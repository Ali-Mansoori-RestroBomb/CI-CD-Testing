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
  test('prints GST lines when GST applies', () => {
    const s = buildEscPosSessionInvoice(args).toString('utf8');
    assert.ok(s.includes('CGST') && s.includes('SGST') && s.includes('Taxable'));
  });
  test('omits all GST/Taxable lines when GST is off (rate 0)', () => {
    const gstOff = { taxableValue: 110, cgstPercent: 0, sgstPercent: 0, cgstAmount: 0, sgstAmount: 0, totalTax: 0, grandTotal: 110 };
    const s = buildEscPosSessionInvoice({ ...args, gstBreakdown: gstOff }).toString('utf8');
    assert.equal(s.includes('CGST'), false, 'no CGST line');
    assert.equal(s.includes('SGST'), false, 'no SGST line');
    assert.equal(s.includes('Taxable'), false, 'no Taxable line');
  });
});
