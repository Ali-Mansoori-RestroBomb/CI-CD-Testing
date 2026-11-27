/**
 * Bill 28 at Jalaram, 1 Sep 2026: "Fulka Roti Ghee" printed FOURTEEN separate
 * times — once at qty 4, then thirteen more at qty 1 — and "Masala Chhas"
 * twice. 21 printed lines for 7 actual dishes.
 *
 * A dine-in bill covers the whole session, so every round a captain punches
 * adds its own line. A table that asks for rotis six times gets six lines. The
 * money was right; the paper was unreadable, and a customer cannot check a bill
 * they cannot read.
 *
 * Identical lines are one line with the quantity summed. "Identical" is strict:
 * anything that could make two lines genuinely different — a different price, a
 * variant, a note, a modifier — keeps them apart.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { escPosOrderBody, buildEscPosSessionInvoice } from './printer.service.js';
import { buildEscPosKOT } from './kot.service.js';

const REST = {
  name: 'Jalaram Kathiyawadi',
  settings: { gstRatePercent: 5, paperWidth: 80, printerType: 'agent', timezone: 'Asia/Kolkata' },
};
const occurrences = (text, s) =>
  (text.match(new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length;

// The table as the captains punched it: rotis in three separate rounds.
const round = (n, items) => ({
  _id: `r${n}`, orderNumber: `ORD-0028-${n}`, tokenNumber: 28, tableNumber: 56,
  orderType: 'dine_in', status: 'served', createdAt: new Date(`2026-09-01T08:0${n}:00Z`),
  items,
});
const ROUNDS = [
  round(1, [
    { name: 'Kaju Gathiya', price: 198, quantity: 1 },
    { name: 'Fulka Roti Ghee', price: 26, quantity: 4 },
  ]),
  round(2, [{ name: 'Fulka Roti Ghee', price: 26, quantity: 1 }]),
  round(3, [{ name: 'Fulka Roti Ghee', price: 26, quantity: 1 }]),
];

const slip = (opts) => escPosOrderBody(ROUNDS[0], REST, opts).toString('latin1');

describe('a bill prints one line per dish, not one per punch', () => {
  test('the same dish ordered in three rounds is a single line with the total quantity', () => {
    const text = slip({ sessionOrders: ROUNDS });
    assert.equal(occurrences(text, 'Fulka Roti Ghee'), 1, 'the customer should see one roti line');
    assert.match(text, /Fulka Roti Ghee\s+6\s+26\.00\s+156\.00/);
  });

  test('merging changes nothing about the money', () => {
    const text = slip({ sessionOrders: ROUNDS });
    // 198 + 6 x 26 = 354, exactly as before.
    assert.match(text, /Sub Total Rs\.354\.00/);
  });

  test('the recap counts dishes, and still counts every piece', () => {
    const text = slip({ sessionOrders: ROUNDS });
    assert.match(text, /ITEMS: 2\s+QTY: 7\s+AMT: 354\.00/);
  });

  test('the same dish at a different price stays on its own line', () => {
    const text = escPosOrderBody(ROUNDS[0], REST, {
      sessionOrders: [round(1, [
        { name: 'Fulka Roti Ghee', price: 26, quantity: 1 },
        { name: 'Fulka Roti Ghee', price: 30, quantity: 1 },
      ])],
    }).toString('latin1');
    assert.equal(occurrences(text, 'Fulka Roti Ghee'), 2, 'two prices are two different sales');
  });

  test('a kitchen note never prints on the bill, and does not split the dish', () => {
    // The note is for the cook: it prints on the KOT, not on the customer's bill.
    const text = escPosOrderBody(ROUNDS[0], REST, {
      sessionOrders: [round(1, [
        { name: 'Paneer Handi', price: 330, quantity: 1 },
        { name: 'Paneer Handi', price: 330, quantity: 1, instructions: 'Greted paneer' },
      ])],
    }).toString('latin1');
    assert.equal(occurrences(text, 'Paneer Handi'), 1, 'same dish, same price — one line, qty 2');
    assert.doesNotMatch(text, /Greted paneer/);
    assert.doesNotMatch(text, /Note:/);
  });

  test('a voided line is left exactly as it is', () => {
    const text = escPosOrderBody(ROUNDS[0], REST, {
      sessionOrders: [round(1, [
        { name: 'Masala Chhas', price: 33, quantity: 1 },
        { name: 'Masala Chhas', price: 33, quantity: 1, billAdjustment: { voided: true } },
      ])],
    }).toString('latin1');
    assert.equal(occurrences(text, 'Masala Chhas'), 1, 'a void must not absorb a live line');
  });
});

describe('the settled dine-in invoice merges the same way', () => {
  const GST = { taxableValue: 354, cgstPercent: 2.5, sgstPercent: 2.5, cgstAmount: 8.85, sgstAmount: 8.85, totalTax: 17.7, grandTotal: 372 };
  const SUMMARY = { rawSubtotal: 354, offerDiscountTotal: 0, manualDiscountAmount: 0, charges: [], roundOff: 0, replacedOfferApplied: false };

  test('one roti line on the invoice the customer is handed', () => {
    const text = buildEscPosSessionInvoice({
      restaurant: REST, table: { tableNumber: 56 }, orders: ROUNDS,
      gstBreakdown: GST, invoiceNumber: 'ORD-0028', paymentInfo: { status: 'paid', method: 'cash' },
      billSummary: SUMMARY,
    }).toString('latin1');
    assert.equal(occurrences(text, 'Fulka Roti Ghee'), 1);
    assert.match(text, /ITEMS: 2\s+QTY: 7\s+AMT: 354\.00/);
  });
});

describe('kitchen notes: on the KOT, never on the bill', () => {
  const noted = [round(1, [{ name: 'Paneer Handi', price: 330, quantity: 1, instructions: 'Less spicy' }])];
  const GST = { taxableValue: 330, cgstPercent: 2.5, sgstPercent: 2.5, cgstAmount: 8.25, sgstAmount: 8.25, totalTax: 16.5, grandTotal: 347 };
  const SUMMARY = { rawSubtotal: 330, offerDiscountTotal: 0, manualDiscountAmount: 0, charges: [], roundOff: 0.5, replacedOfferApplied: false };

  test('the table bill does not print the note', () => {
    const text = buildEscPosSessionInvoice({
      restaurant: REST, table: { tableNumber: 5 }, orders: noted,
      gstBreakdown: GST, invoiceNumber: 'ORD-0099', paymentInfo: { status: 'paid', method: 'cash' },
      billSummary: SUMMARY,
    }).toString('latin1');
    assert.match(text, /Paneer Handi/);
    assert.doesNotMatch(text, /Less spicy/);
  });

  test('the KOT still carries it for the cook', () => {
    const text = buildEscPosKOT(noted[0], REST).toString('latin1');
    assert.match(text, /Less spicy/i);
  });
});
