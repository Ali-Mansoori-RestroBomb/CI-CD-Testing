// Which reads survive a cold start with no signal. Fast POS in cafe spot mode needs
// the spot list as much as it needs the menu — without it the POS renders a menu it
// cannot punch anywhere.
import { describe, it, expect, vi } from 'vitest';

vi.mock('../offlineDb.js', () => ({ idbGet: async () => null, idbSet: async () => {} }));

import { isCacheableGet } from '../offlineCache.js';

describe('offline read cache coverage', () => {
  it('covers the spot list Fast POS punches into', () => {
    expect(isCacheableGet('/restaurants/abc123/tables/for-order')).toBe(true);
  });

  it('still covers the reads it always did', () => {
    expect(isCacheableGet('/restaurants/me')).toBe(true);
    expect(isCacheableGet('/restaurants/abc123/menu/order-items')).toBe(true);
    expect(isCacheableGet('/restaurants/me/frequent-items')).toBe(true);
    expect(isCacheableGet('/restaurants/abc123/orders/active-by-table')).toBe(true);
    expect(isCacheableGet('/restaurants/abc123/tables/t1/bill')).toBe(true);
  });

  it('does not cache the orders list — the KDS and the POS fetch that same path with\n     different params, and the cache key ignores params, so they would overwrite\n     each other', () => {
    expect(isCacheableGet('/restaurants/abc123/orders')).toBe(false);
  });

  it('ignores unrelated reads', () => {
    expect(isCacheableGet('/restaurants/abc123/analytics/summary')).toBe(false);
    expect(isCacheableGet(undefined)).toBe(false);
  });
});
