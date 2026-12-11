// buildPaymentBreakdown groups sales by payment method for the Cash Register drawer:
// per method → order count, amount, discount, and top items sold (qty + revenue).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildPaymentBreakdown } from './shift.controller.js';

describe('buildPaymentBreakdown', () => {
  const orders = [
    { status: 'served', paymentMethod: 'cash', total: 140, discountAmount: 0, items: [{ name: 'Momo', quantity: 1, price: 140 }] },
    { status: 'served', paymentMethod: 'manual', total: 100, discountAmount: 10, items: [{ name: 'Chai', quantity: 2, price: 50 }] },
    { status: 'served', paymentMethod: 'upi', total: 200, discountAmount: 0, items: [{ name: 'Pizza', quantity: 1, price: 200 }] },
    { status: 'cancelled', paymentMethod: 'cash', total: 999, items: [{ name: 'Ghost', quantity: 9, price: 111 }] },
    { status: 'served', paymentMethod: null, total: 50, items: [{ name: 'Water', quantity: 1, price: 50 }] },
  ];

  test('cash folds in manual; counts/amount/discount are per method', () => {
    const bm = buildPaymentBreakdown(orders);
    assert.equal(bm.cash.count, 2, 'cash + manual');
    assert.equal(bm.cash.amount, 240);
    assert.equal(bm.cash.discount, 10);
    assert.equal(bm.upi.count, 1);
    assert.equal(bm.upi.amount, 200);
    assert.equal(bm.card.count, 0);
  });

  test('missing payment method buckets into UNPAID, not online', () => {
    const bm = buildPaymentBreakdown(orders);
    assert.equal(bm.unpaid.count, 1, 'the null-payment order is unpaid (still open / cooking)');
    assert.equal(bm.unpaid.amount, 50);
    assert.equal(bm.unpaid.items[0].name, 'Water');
    assert.equal(bm.online.count, 0, 'online only counts explicit online payments');
  });

  test('explicit online payment counts as online, not unpaid', () => {
    const bm = buildPaymentBreakdown([
      { status: 'served', paymentMethod: 'online', total: 300, items: [{ name: 'Combo', quantity: 1, price: 300 }] },
    ]);
    assert.equal(bm.online.count, 1);
    assert.equal(bm.online.amount, 300);
    assert.equal(bm.unpaid.count, 0);
  });

  test('cancelled orders are excluded entirely', () => {
    const bm = buildPaymentBreakdown(orders);
    // The cancelled cash order (Ghost x9, ₹999) must not appear anywhere.
    const allItems = [...bm.cash.items, ...bm.upi.items, ...bm.card.items, ...bm.online.items];
    assert.ok(!allItems.some((i) => i.name === 'Ghost'));
    assert.equal(bm.cash.amount, 240, 'cancelled ₹999 not summed');
  });

  test('items are aggregated with qty + revenue and sorted by qty desc', () => {
    const bm = buildPaymentBreakdown(orders);
    // cash has Momo(qty1) + Chai(qty2) → Chai first (higher qty).
    assert.equal(bm.cash.items[0].name, 'Chai');
    assert.equal(bm.cash.items[0].qty, 2);
    assert.equal(bm.cash.items[0].revenue, 100); // 2 x 50
    assert.equal(bm.cash.items[1].name, 'Momo');
    assert.equal(bm.cash.items[1].revenue, 140);
  });

  test('post-settle voided item lines are skipped', () => {
    const bm = buildPaymentBreakdown([{
      status: 'served', paymentMethod: 'cash', total: 50,
      items: [
        { name: 'Voided Pizza', quantity: 1, price: 200, billAdjustment: { voided: true, originalQty: 1 } },
        { name: 'Chai', quantity: 1, price: 50 },
      ],
    }]);
    assert.ok(!bm.cash.items.some((i) => i.name === 'Voided Pizza'), 'voided line stays out');
    assert.equal(bm.cash.items[0].name, 'Chai');
  });

  test('topN caps the item list per method', () => {
    const many = [{
      status: 'served', paymentMethod: 'cash', total: 0,
      items: [
        { name: 'A', quantity: 5, price: 1 },
        { name: 'B', quantity: 4, price: 1 },
        { name: 'C', quantity: 3, price: 1 },
      ],
    }];
    const bm = buildPaymentBreakdown(many, { topN: 2 });
    assert.equal(bm.cash.items.length, 2);
    assert.deepEqual(bm.cash.items.map((i) => i.name), ['A', 'B']);
  });
});
