import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { escPosOrderBody, buildEscPosSessionInvoice } from './printer.service.js';

function bufToText(buf) { return Buffer.isBuffer(buf) ? buf.toString('latin1') : String(buf); }

describe('receipt shows the check number', () => {
  it('escPosOrderBody prints checkNumber when present (round 2)', () => {
    const order = { orderNumber: 'ORD-0100-2', checkNumber: 'ORD-0100', roundSeq: 2, items: [{ name: 'Tea', price: 50, quantity: 1 }], createdAt: new Date('2026-07-04T10:00:00Z') };
    const text = bufToText(escPosOrderBody(order, { settings: {} }));
    assert.ok(text.includes('ORD-0100'), 'should show the check number');
  });
  it('falls back to orderNumber when no checkNumber (legacy)', () => {
    const order = { orderNumber: 'ORD-0042', items: [{ name: 'Tea', price: 50, quantity: 1 }], createdAt: new Date('2026-07-04T10:00:00Z') };
    const text = bufToText(escPosOrderBody(order, { settings: {} }));
    assert.ok(text.includes('ORD-0042'));
  });

  it('session invoice prints a Bill line with the check number', () => {
    const buf = buildEscPosSessionInvoice({
      restaurant: { name: 'Cafe', settings: {} },
      table: { tableNumber: 5 },
      orders: [{ checkNumber: 'ORD-0100', items: [{ name: 'Tea', price: 50, quantity: 1 }] }],
      gstBreakdown: null,
      invoiceNumber: 'INV-1',
      paymentInfo: null,
      billSummary: null,
    });
    const text = bufToText(buf);
    assert.ok(text.includes('Bill No.'), 'invoice should have a Bill No. line');
    assert.ok(text.includes('ORD-0100'), 'invoice Bill line should show the check number');
  });
});
