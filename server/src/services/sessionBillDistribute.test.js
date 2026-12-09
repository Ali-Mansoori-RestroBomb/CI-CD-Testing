/**
 * Unit tests for allocateByWeight / distributeSessionTotals — the proportional
 * split used to push a session-level grandTotal + discount onto each round so the
 * Orders list, drawer, and analytics reflect discounts on dine-in bills.
 *
 * Run:
 *   cd server && node --test src/services/sessionBillDistribute.test.js
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { allocateByWeight, distributeSessionTotals } from './sessionBill.service.js';

const sum = (a) => a.reduce((s, x) => s + x, 0);

describe('allocateByWeight', () => {
  test('splits proportionally and sums exactly to total', () => {
    const parts = allocateByWeight([100, 300], 162);
    assert.equal(sum(parts), 162);
    assert.deepEqual(parts, [40.5, 121.5]);
  });

  test('largest-remainder keeps the sum exact when it does not divide evenly', () => {
    const parts = allocateByWeight([1, 1, 1], 100); // 33.33 each → must total 100
    assert.equal(sum(parts), 100);
    // one row absorbs the extra cent
    assert.deepEqual(parts.map((p) => Math.round(p * 100)), [3334, 3333, 3333]);
  });

  test('all-zero weights fall back to an even split', () => {
    const parts = allocateByWeight([0, 0], 50);
    assert.equal(sum(parts), 50);
    assert.deepEqual(parts, [25, 25]);
  });

  test('empty input returns empty array', () => {
    assert.deepEqual(allocateByWeight([], 100), []);
  });
});

describe('distributeSessionTotals', () => {
  test('distributes grandTotal + discount across rounds by raw subtotal', () => {
    const orders = [
      { _id: 'a', items: [{ quantity: 1, price: 100 }] },
      { _id: 'b', items: [{ quantity: 1, price: 300 }] },
    ];
    // 400 subtotal, 10% off = 40 discount, grandTotal 360.
    const out = distributeSessionTotals(orders, 360, 40);
    assert.equal(sum(out.map((o) => o.total)), 360);
    assert.equal(sum(out.map((o) => o.discountAmount)), 40);
    assert.deepEqual(out.find((o) => o._id === 'a'), { _id: 'a', total: 90, discountAmount: 10 });
    assert.deepEqual(out.find((o) => o._id === 'b'), { _id: 'b', total: 270, discountAmount: 30 });
  });

  test('single-round dine-in gets the whole discount (matches counter behaviour)', () => {
    const orders = [{ _id: 'x', items: [{ quantity: 1, price: 180 }] }];
    const out = distributeSessionTotals(orders, 162, 18);
    assert.deepEqual(out, [{ _id: 'x', total: 162, discountAmount: 18 }]);
  });
});
