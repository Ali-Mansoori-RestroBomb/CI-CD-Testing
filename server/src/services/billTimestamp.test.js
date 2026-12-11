// A bill's printed time must not depend on WHICH path printed it.
//
// Jalaram, 2026-09-21: the same paid bill (No. 157, Table 56) printed twice. The
// slip handed over at settle said 21:21; the reprint said 20:55. The settle path
// (buildEscPosSessionInvoice) stamps `new Date()`, i.e. the moment it happens to be
// printed; the reprint path (escPosOrderBody) stamps order.createdAt, i.e. when the
// first round was punched — a different instant entirely. A paid bill's time is when
// it was paid, and that is stamped identically on the session and every order
// (payment.paidAt), so both paths read it and a duplicate matches its original.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildEscPosSessionInvoice, escPosOrderBody } from './printer.service.js';

const PUNCHED = '2026-09-21T15:25:00.000Z'; // 20:55 IST — first round punched
const PAID = '2026-09-21T15:51:00.000Z';     // 21:21 IST — settled

const restaurant = {
  name: 'Jalaram Kathiyawadi',
  settings: { timezone: 'Asia/Kolkata', billLayout: { template: 'classic' } },
};
const item = { name: 'Masala Dosa', price: 140, quantity: 1 };
const text = (buf) => Buffer.from(buf).toString('latin1');

const orderBase = {
  orderNumber: 'ORD-0157', tokenNumber: 157, orderType: 'dine_in', tableNumber: 56,
  billedByName: 'ARUN CAPTAIN', items: [item], subtotal: 140, total: 140, createdAt: PUNCHED,
};

describe('bill timestamp — settle print and reprint agree', () => {
  test('a paid session invoice shows when it was paid, not when it happens to be printed', () => {
    const buf = buildEscPosSessionInvoice({
      restaurant, table: { tableNumber: 56 }, orders: [orderBase],
      gstBreakdown: { taxableValue: 140, cgst: 0, sgst: 0, total: 140 },
      invoiceNumber: 'INV-157',
      paymentInfo: { status: 'paid', method: 'cash', paidAt: PAID },
    });
    const out = text(buf);
    assert.match(out, /21:21/);
    assert.doesNotMatch(out, /20:55/);
  });

  test('a paid order reprint shows the same paid time as the settle print — not the punch time', () => {
    const paid = { ...orderBase, payment: { status: 'paid', method: 'cash', paidAt: PAID } };
    const out = text(escPosOrderBody(paid, restaurant));
    assert.match(out, /21:21/);
    assert.doesNotMatch(out, /20:55/);
  });

  test('an unpaid order still shows when it was punched — nothing was paid yet to date it by', () => {
    const out = text(escPosOrderBody(orderBase, restaurant));
    assert.match(out, /20:55/);
  });

  test('a paid order with no paidAt on record falls back to the punch time, never to an invented one', () => {
    const noStamp = { ...orderBase, payment: { status: 'paid', method: 'cash' } };
    assert.match(text(escPosOrderBody(noStamp, restaurant)), /20:55/);
  });
});
