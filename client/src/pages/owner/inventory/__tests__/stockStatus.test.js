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

  // Same definition as inventory v2's stockStatus — at par counts as low.
  it('LOW at or below par; above par is fine', () => {
    expect(stockStatus({ currentStock: 4, minimumStock: 5 })).toBe('low');
    expect(stockStatus({ currentStock: 5, minimumStock: 5 })).toBe('low');
    expect(stockStatus({ currentStock: 6, minimumStock: 5 })).toBe(null);
  });

  it('no par set means never LOW — the Brain suggestion does not count', () => {
    expect(stockStatus({ currentStock: 2, minimumStock: 0, suggestedMinimumStock: 8 })).toBe(null);
    expect(stockStatus({ currentStock: 6, minimumStock: 5, suggestedMinimumStock: 10 })).toBe(null);
  });

  it('a row with no stock figure (Preparation) is untracked, not OUT', () => {
    expect(stockStatus({ name: 'Masala mix' })).toBe(null);
  });
  it('float noise from stock writes does not lift an at-par item out of LOW', () => {
    expect(stockStatus({ currentStock: 4.94 - 1.94, minimumStock: 3 })).toBe('low');
  });
});
