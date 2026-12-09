/**
 * GST collected is DERIVED from what was stored, never by re-applying the current
 * rate — so it survives a rate change and reports zero for bills that predate GST
 * being switched on. Two implementations exist (this JS one for the drawer, and
 * the Mongo pipeline in salesReport.service.js); these cases pin the contract both
 * must satisfy.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { gstCollectedForOrder } from './sessionBill.service.js';

describe('gstCollectedForOrder', () => {
  test('an outlet with no GST rate reports nothing, whatever the row looks like', () => {
    assert.equal(gstCollectedForOrder({ subtotal: 300, total: 315 }, 0), 0);
    assert.equal(gstCollectedForOrder({ subtotal: 300, total: 315 }, undefined), 0);
    assert.equal(gstCollectedForOrder({ subtotal: 20, total: 15, manualDiscount: { amount: 423 } }, 0), 0);
  });

  test('plain bill: total − subtotal is the tax', () => {
    assert.equal(gstCollectedForOrder({ subtotal: 300, total: 315 }, 5), 15);
  });

  test('charges are inside the taxable base, so they are not counted as tax', () => {
    // taxable 110 → 5% = 5.50 → grand 115.50 rounded to 116, round-off 0.50
    const order = { subtotal: 100, charges: [{ amount: 10 }], roundOff: 0.5, total: 116 };
    assert.equal(gstCollectedForOrder(order, 5), 5.5);
  });

  test('delivery rides outside the taxable base and is not tax', () => {
    assert.equal(gstCollectedForOrder({ subtotal: 100, deliveryCharge: 40, total: 145 }, 5), 5);
  });

  test('a discount lowers the taxable base and the tax with it', () => {
    // 300 − 100 = 200 taxable → 5% = 10 → 210
    const order = { subtotal: 300, manualDiscount: { amount: 100 }, total: 210 };
    assert.equal(gstCollectedForOrder(order, 5), 10);
  });

  test('a bill from before GST was switched on reports zero, not invented tax', () => {
    assert.equal(gstCollectedForOrder({ subtotal: 300, total: 300 }, 5), 0);
  });

  test('never returns a negative, even if a stored total is below its taxable base', () => {
    assert.equal(gstCollectedForOrder({ subtotal: 300, total: 250 }, 5), 0);
  });

  test('a stale discount bigger than the order cannot invent tax', () => {
    // Real prod row: 423 discount on a 20 item, total 15, on a store with no GST.
    // The taxable base collapses to 0, so there is nothing the residual can be tax on.
    const order = { subtotal: 20, total: 15, discountAmount: 5, manualDiscount: { amount: 423 } };
    assert.equal(gstCollectedForOrder(order, 5), 0);
  });

  test('a residual above the top GST slab is a data mismatch, not tax', () => {
    // taxable 100, but the total is 200 — no legal rate produces 100 of tax.
    assert.equal(gstCollectedForOrder({ subtotal: 100, total: 200 }, 5), 28, 'clamped to 28%');
  });

  test('counts an offer discount from appliedOffer (not the non-existent `offer`)', () => {
    // 300 - 100 offer = 200 taxable -> 5% = 210
    const order = { subtotal: 300, total: 210, appliedOffer: { discountAmount: 100 } };
    assert.equal(gstCollectedForOrder(order, 5), 10);
  });

  test('counts combo discounts too', () => {
    const order = { subtotal: 300, total: 210, appliedCombos: [{ discountAmount: 60 }, { discountAmount: 40 }] };
    assert.equal(gstCollectedForOrder(order, 5), 10);
  });

  test('is defensive about missing fields', () => {
    assert.equal(gstCollectedForOrder(null, 5), 0);
    assert.equal(gstCollectedForOrder({}, 5), 0);
    assert.equal(gstCollectedForOrder({ total: 500 }, 5), 0, 'no subtotal → no taxable base → no tax');
    assert.equal(gstCollectedForOrder({ subtotal: 100, total: 105, charges: null }, 5), 5);
  });

  test('rounds to paise rather than leaking float drift', () => {
    // 95 at 5% = 4.75
    assert.equal(gstCollectedForOrder({ subtotal: 95, total: 99.75 }, 5), 4.75);
  });
});
