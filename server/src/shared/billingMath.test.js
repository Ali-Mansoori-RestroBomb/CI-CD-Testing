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

test('computeBill — an exempt line is billed at full price with zero GST, not dropped from the total', () => {
  // Guards the exact bug this fix closes: taxableAmount used to be the ONLY
  // input to grandTotal, so an exempt line's price never made it into the
  // customer's total at all — a ₹20 mineral water became free, not tax-free.
  const r = computeBill({
    items: [
      { name: 'Thali', qty: 1, unitPrice: 100 },
      { name: 'Mineral Water', qty: 1, unitPrice: 20, taxExempt: true },
    ],
    gstRatePercent: 5,
  });
  assert.equal(r.subtotal, 120);           // full value, exempt line included
  assert.equal(r.exemptSubtotal, 20);
  assert.equal(r.taxableAmount, 100);      // GST base excludes the exempt line
  assert.equal(r.gstAmount, 5);            // 5% of 100 only, not of 120
  assert.equal(r.grandTotal, 125);         // 100 + 5 GST + 20 exempt — water is still PAID for
});

test('computeBill — an order of only exempt lines charges zero GST', () => {
  const r = computeBill({
    items: [{ name: 'Wafer packet', qty: 2, unitPrice: 20, taxExempt: true }],
    gstRatePercent: 5,
  });
  assert.equal(r.subtotal, 40);
  assert.equal(r.exemptSubtotal, 40);
  assert.equal(r.taxableAmount, 0);
  assert.equal(r.gstAmount, 0);
  assert.equal(r.grandTotal, 40);
});

test('computeBill — a manual discount still only reduces the taxable slice, exempt line untouched', () => {
  const r = computeBill({
    items: [
      { name: 'Thali', qty: 1, unitPrice: 100 },
      { name: 'Mineral Water', qty: 1, unitPrice: 20, taxExempt: true },
    ],
    gstRatePercent: 5,
    manualDiscount: { type: 'flat', value: 20, reason: 'complaint' },
  });
  assert.equal(r.taxableAmount, 80);       // 100 - 20 discount
  assert.equal(r.gstAmount, 4);
  assert.equal(r.grandTotal, 104);         // 80 + 4 + 20 (water pays full, undiscounted)
});
