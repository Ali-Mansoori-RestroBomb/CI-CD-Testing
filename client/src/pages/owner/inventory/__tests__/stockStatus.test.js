/**
 * BUG-014 — one OUT/LOW rule for All Stock, the Restock list and (on the
 * server, utils/restockStatus.js) the Restock tile count.
 */
import { describe, it, expect } from 'vitest';
import { stockStatus } from '../stockStatus.js';

describe('stockStatus', () => {
  it('OUT at zero or below, with or without a par', () => {
    expect(stockStatus({ currentStock: 0, minimumStock: 0 })).toBe('out');
    // Sales can drive stock negative — this used to drop off the Restock list.
    expect(stockStatus({ currentStock: -3, minimumStock: 0 })).toBe('out');
    expect(stockStatus({ currentStock: -3, minimumStock: 5 })).toBe('out');
  });

  it('LOW strictly below par; at par is fine', () => {
    expect(stockStatus({ currentStock: 4, minimumStock: 5 })).toBe('low');
    expect(stockStatus({ currentStock: 5, minimumStock: 5 })).toBe(null);
  });

  it('uses the Brain suggestion only when no par is set, and only when below it', () => {
    expect(stockStatus({ currentStock: 2, minimumStock: 0, suggestedMinimumStock: 8 })).toBe('low');
    expect(stockStatus({ currentStock: 20, minimumStock: 0, suggestedMinimumStock: 8 })).toBe(null);
  });

  it('a row with no stock figure (Preparation) is untracked, not OUT', () => {
    expect(stockStatus({ name: 'Masala mix' })).toBe(null);
  });
});
