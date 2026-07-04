import { describe, it, expect } from 'vitest';
import { expectedCash, sumDenominations, varianceState } from './cashMath.js';

describe('cashMath', () => {
  it('expectedCash = float + sales + deposits − expenses − withdrawals', () => {
    expect(expectedCash({ openingFloat: 2000, sales: 8450, deposits: 0, expenses: 1200, withdrawals: 500 })).toBe(8750);
  });
  it('sumDenominations multiplies note × count', () => {
    expect(sumDenominations([{ note: 500, count: 20 }, { note: 200, count: 2 }, { note: 10, count: 0 }])).toBe(10400);
  });
  it('varianceState: matched within tolerance = warning/positive, short = negative', () => {
    expect(varianceState(0).tone).toBe('positive');
    expect(varianceState(-20).tone).toBe('warning');   // within ±50
    expect(varianceState(-120).tone).toBe('negative'); // short beyond tolerance
    expect(varianceState(300).tone).toBe('positive');  // over beyond tolerance
  });
});
