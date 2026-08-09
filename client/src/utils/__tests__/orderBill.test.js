import { describe, it, expect } from 'vitest';
import { orderGstBreakdown, gstOnBase } from '../orderBill.js';

const order = (over = {}) => ({
  items: [{ name: 'Coffee', quantity: 1, price: 100 }],
  subtotal: 100,
  total: 105,
  ...over,
});

describe('orderGstBreakdown', () => {
  it('returns null when the outlet has no GST configured', () => {
    expect(orderGstBreakdown(order(), 0)).toBe(null);
    expect(orderGstBreakdown(order(), undefined)).toBe(null);
    expect(orderGstBreakdown(null, 5)).toBe(null);
  });

  it('splits the rate evenly into CGST and SGST', () => {
    const b = orderGstBreakdown(order(), 5);
    expect(b.taxableValue).toBe(100);
    expect(b.cgstPercent).toBe(2.5);
    expect(b.sgstPercent).toBe(2.5);
    expect(b.cgstAmount).toBe(2.5);
    expect(b.sgstAmount).toBe(2.5);
    expect(b.totalTax).toBe(5);
    expect(b.grandTotal).toBe(105);
    expect(b.roundOff).toBe(0);
  });

  it('taxes charges along with the items', () => {
    const b = orderGstBreakdown(
      order({ charges: [{ name: 'Container', amount: 10 }], total: 116 }),
      5,
    );
    expect(b.taxableValue).toBe(110);
    expect(b.totalTax).toBe(5.5);
    // Server rounds the grand total to the rupee; round-off carries the remainder.
    expect(b.grandTotal).toBe(116);
    expect(b.roundOff).toBe(0.5);
  });

  it('removes the discount from the taxable base', () => {
    const b = orderGstBreakdown(order({ discountAmount: 20, total: 84 }), 5);
    expect(b.taxableValue).toBe(80);
    expect(b.totalTax).toBe(4);
    expect(b.grandTotal).toBe(84);
  });

  it('keeps the delivery fee out of the taxable base but inside the total', () => {
    const b = orderGstBreakdown(order({ deliveryCharge: 40, total: 145 }), 5);
    expect(b.taxableValue).toBe(100);
    expect(b.totalTax).toBe(5);
    expect(b.grandTotal).toBe(145);
    expect(b.roundOff).toBe(0);
  });

  it('never contradicts the stored total — drift lands in round-off', () => {
    // A legacy order whose total predates the GST fix still displays its own total.
    const b = orderGstBreakdown(order({ total: 100 }), 5);
    expect(b.grandTotal).toBe(100);
    expect(b.roundOff).toBe(-5);
  });

  it('ignores voided lines when no stored subtotal is present', () => {
    const b = orderGstBreakdown(
      {
        items: [
          { quantity: 1, price: 100 },
          { quantity: 1, price: 60, billAdjustment: { voided: true } },
        ],
        total: 105,
      },
      5,
    );
    expect(b.taxableValue).toBe(100);
  });
});

describe('gstOnBase — surfaces holding loose numbers (spot bill, unpunched cart)', () => {
  it('returns null without a GST rate', () => {
    expect(gstOnBase({ subtotal: 100, gstRatePercent: 0 })).toBe(null);
    expect(gstOnBase({ subtotal: 100 })).toBe(null);
  });

  it('derives the total with the server nearest-rupee round when none is stored', () => {
    // 300 + 5% = 315 exactly
    expect(gstOnBase({ subtotal: 300, gstRatePercent: 5 }).grandTotal).toBe(315);
    // 110 + 5% = 115.50 → 116
    expect(gstOnBase({ subtotal: 100, chargesTotal: 10, gstRatePercent: 5 }).grandTotal).toBe(116);
  });

  it('defers to a stored total when the server already decided one', () => {
    const b = gstOnBase({ subtotal: 300, storedTotal: 315, gstRatePercent: 5 });
    expect(b.grandTotal).toBe(315);
    expect(b.roundOff).toBe(0);
  });

  it('adds delivery outside the taxable base', () => {
    const b = gstOnBase({ subtotal: 100, deliveryCharge: 40, gstRatePercent: 5 });
    expect(b.taxableValue).toBe(100);
    expect(b.totalTax).toBe(5);
    expect(b.grandTotal).toBe(145);
  });

  it('taxes the post-discount base', () => {
    const b = gstOnBase({ subtotal: 300, discount: 100, gstRatePercent: 5 });
    expect(b.taxableValue).toBe(200);
    expect(b.grandTotal).toBe(210);
  });

  it('never taxes a negative base', () => {
    const b = gstOnBase({ subtotal: 100, discount: 500, gstRatePercent: 5 });
    expect(b.taxableValue).toBe(0);
    expect(b.grandTotal).toBe(0);
  });
});
