/**
 * A dine-in bill covers the SESSION, not one round.
 *
 * Table 43 on 23 Aug ordered three times — 310, then 78, then 20 — and paid 428.
 * Reprinting the bill billed 310 and printed a grand total of 326, because
 * settle builds a session invoice while the reprint path built from the single
 * order it was fired from. Staff print bills, so customers were handed slips
 * 100+ short of what they paid.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { escPosOrderBody } from './printer.service.js';

const restaurant = {
  name: 'Jalaram Kathiyawadi',
  settings: { gstRatePercent: 5, paperWidth: 80, printerType: 'agent', timezone: 'Asia/Kolkata' },
};

/** The real session, as it sits in the database. */
const round1 = {
  _id: 'r1', orderNumber: 'ORD-0146', tokenNumber: 132, tableNumber: 43,
  orderType: 'dine_in', status: 'served', createdAt: new Date('2026-08-23T17:20:01Z'),
  subtotal: 310,
  items: [
    { name: 'Sev Tameta', price: 138, quantity: 1 },
    { name: 'Khichdi Kadhi', price: 120, quantity: 1 },
    { name: 'Fulka Roti Ghee', price: 26, quantity: 2 },
  ],
};
const round2 = {
  _id: 'r2', orderNumber: 'ORD-0146-2', tableNumber: 43, orderType: 'dine_in',
  status: 'served', createdAt: new Date('2026-08-23T17:28:44Z'), subtotal: 78,
  items: [{ name: 'Fulka Roti Ghee', price: 26, quantity: 3 }],
};
const round3 = {
  _id: 'r3', orderNumber: 'ORD-0146-3', tableNumber: 43, orderType: 'dine_in',
  status: 'served', createdAt: new Date('2026-08-23T17:29:51Z'), subtotal: 20,
  items: [{ name: 'Minarl Water', price: 20, quantity: 1 }],
};
const ROUNDS = [round1, round2, round3];

/** The slip as text, so assertions read like the paper the customer is handed. */
const slip = (order, opts) => escPosOrderBody(order, restaurant, opts).toString('latin1');

describe('bill slip — dine-in session rounds', () => {
  test('billing from the first round alone under-charges (the bug)', () => {
    const text = slip(round1, {});
    // 310 + 5% = 325.50 -> 326. This is what was printed while 428 was collected.
    assert.match(text, /Sub Total Rs\.310\.00/);
    assert.doesNotMatch(text, /Minarl Water/, 'round 3 is absent, as it was on the day');
  });

  test('with the session rounds it bills all three — 408, grand total 428', () => {
    const text = slip(round1, { sessionOrders: ROUNDS });
    assert.match(text, /Sub Total Rs\.408\.00/);
    assert.match(text, /GRAND TOTAL\s+Rs\.428\.00/);
  });

  test('every round\'s items appear on the slip', () => {
    const text = slip(round1, { sessionOrders: ROUNDS });
    for (const name of ['Sev Tameta', 'Khichdi Kadhi', 'Fulka Roti Ghee', 'Minarl Water']) {
      assert.ok(text.includes(name), `${name} missing from the bill`);
    }
  });

  test('the recap line counts the whole table, not one round', () => {
    const text = slip(round1, { sessionOrders: ROUNDS });
    // 4 dishes across the three rounds, 8 pieces. Fulka Roti Ghee was punched
    // twice (2 in round 1, 3 in round 2) and now prints as ONE line of 5 — see
    // mergeBillLines. The count is of dishes; the pieces and the money are
    // untouched.
    assert.match(text, /ITEMS: 4\s+QTY: 8\s+AMT: 408\.00/);
    assert.match(text, /Fulka Roti Ghee\s+5\s+26\.00\s+130\.00/);
  });

  test('GST is charged on the session total, not the first round', () => {
    const text = slip(round1, { sessionOrders: ROUNDS });
    // 408 * 2.5% = 10.20 each side. The stale slip showed 7.75.
    assert.match(text, /CGST 2\.5%\s+Rs\.10\.20/);
    assert.match(text, /SGST 2\.5%\s+Rs\.10\.20/);
    assert.doesNotMatch(text, /7\.75/, 'the first-round tax must be gone');
  });

  test('a cancelled round is excluded from the bill', () => {
    const text = slip(round1, { sessionOrders: [...ROUNDS, { ...round3, _id: 'r4', status: 'cancelled', items: [{ name: 'Cancelled Dish', price: 500, quantity: 1 }] }] });
    assert.doesNotMatch(text, /Cancelled Dish/);
    assert.match(text, /Sub Total Rs\.408\.00/, 'a cancelled round adds nothing');
  });

  test('a counter slip is unchanged — one order really is the whole bill', () => {
    const counter = {
      _id: 'c1', orderNumber: 'ORD-9', tokenNumber: 5, orderType: 'counter',
      status: 'served', createdAt: new Date('2026-08-23T17:20:01Z'), subtotal: 100,
      items: [{ name: 'Tea', price: 100, quantity: 1 }],
    };
    const text = slip(counter, {});
    assert.match(text, /Sub Total Rs\.100\.00/);
    assert.match(text, /GRAND TOTAL\s+Rs\.105\.00/);
  });
});
