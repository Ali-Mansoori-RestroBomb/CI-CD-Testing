import { describe, it, expect } from 'vitest';
import { toStockQty, toPacks, perUnitCost, perPackCost } from '../packMath.js';

describe('packMath', () => {
  it('(a) packs ↔ stock units', () => {
    expect(toStockQty(2, 9.6)).toBe(19.2);
    expect(toPacks(19.2, 9.6)).toBe(2);
    expect(toPacks(20, 9.6)).toBeNull(); // not a whole number of packs
    expect(toPacks(5, null)).toBeNull();
  });

  it('(b) ₹480 for a 9.6 kg sack is ₹50 per kg, not ₹480 per kg', () => {
    expect(perUnitCost(480, 9.6)).toBe(50);
    expect(perPackCost(50, 9.6)).toBe(480);
  });

  it('(d) per-unit cost keeps its precision; only per-pack (display) is rounded', () => {
    expect(perUnitCost(45, 1000)).toBe(0.045);
    expect(perUnitCost(100, 3)).toBe(33.333333);
  });

  it('(c) with no pack size, the price is already per unit', () => {
    expect(perUnitCost(60, null)).toBe(60);
  });
});
