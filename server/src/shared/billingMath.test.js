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
  assert.equal(result.grandTotal, 331); // rounded from 330.75
  assert.equal(result.roundOff, 0.25); // 331 - 330.75
});

test('computeBill — flat charge added to taxable, taxed, rounded', () => {
  const r = computeBill({ items: [{ name: 'Tea', qty: 1, unitPrice: 100 }], gstRatePercent: 5, charges: [{ name: 'Container', amount: 10 }] });
  assert.equal(r.subtotal, 100);
  assert.equal(r.chargesTotal, 10);
  assert.equal(r.taxableAmount, 110);          // 100 + 10 charge
  assert.equal(r.gstAmount, 5.5);              // 5% of 110
  assert.equal(r.grandTotal, 116);             // round(115.5)
  assert.equal(r.roundOff, 0.5);               // 116 - 115.5
});

test('computeBill — no charges leaves totals unchanged (round to nearest rupee)', () => {
  const r = computeBill({ items: [{ name: 'X', qty: 1, unitPrice: 100 }], gstRatePercent: 5 });
  assert.equal(r.chargesTotal, 0);
  assert.equal(r.grandTotal, 105);
  assert.equal(r.roundOff, 0);
});
