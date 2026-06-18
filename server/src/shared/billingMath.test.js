import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeBill } from './billingMath.js';

test('computeBill — single item, 5% GST, no discounts', () => {
  const result = computeBill({
    items: [{ name: 'Paneer', qty: 2, unitPrice: 100 }],
    gstRatePercent: 5,
    manualDiscount: null,
    offerDiscounts: [],
  });
  assert.equal(result.subtotal, 200);
  assert.equal(result.gstAmount, 10);
  assert.equal(result.grandTotal, 210);
});

test('computeBill — manual flat discount applied before GST', () => {
  const result = computeBill({
    items: [{ name: 'Paneer', qty: 1, unitPrice: 200 }],
    gstRatePercent: 5,
    manualDiscount: { type: 'flat', value: 20, reason: 'complaint' },
    offerDiscounts: [],
  });
  assert.equal(result.subtotal, 200);
  assert.equal(result.manualDiscountAmount, 20);
  assert.equal(result.taxableAmount, 180);
  assert.equal(result.gstAmount, 9);
  assert.equal(result.grandTotal, 189);
});

test('computeBill — percentage manual discount + offer line', () => {
  const result = computeBill({
    items: [
      { name: 'Burger', qty: 2, unitPrice: 150 },
      { name: 'Fries', qty: 1, unitPrice: 80 },
    ],
    gstRatePercent: 5,
    manualDiscount: { type: 'percent', value: 10, reason: 'regular_customer' },
    offerDiscounts: [{ name: 'Combo10', amount: 30 }],
  });
  assert.equal(result.subtotal, 380);
  assert.equal(result.offerDiscountAmount, 30);
  assert.equal(result.manualDiscountAmount, 35); // 10% of 350
  assert.equal(result.taxableAmount, 315);
  assert.equal(result.gstAmount, 15.75);
  assert.equal(result.grandTotal, 330.75);
});
