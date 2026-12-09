// Which reads survive a cold start with no signal. Fast POS in cafe spot mode needs
// the spot list as much as it needs the menu — without it the POS renders a menu it
// cannot punch anywhere.
import { describe, it, expect, vi } from 'vitest';

vi.mock('../offlineDb.js', () => ({ idbGet: async () => null, idbSet: async () => {} }));

import { isCacheableGet, cacheKey } from '../offlineCache.js';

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

  it('covers the orders list, so the Orders page renders during an outage', () => {
    expect(isCacheableGet('/restaurants/abc123/orders')).toBe(true);
  });

  it('covers the receipt logo, so browser-print stores keep it during an outage', () => {
    expect(isCacheableGet('/restaurants/me/logo-print')).toBe(true);
  });

  it('ignores unrelated reads', () => {
    expect(isCacheableGet('/restaurants/abc123/analytics/summary')).toBe(false);
    expect(isCacheableGet(undefined)).toBe(false);
  });
});

// The orders list is only safe to cache because the key carries the query. The KDS and
// the Orders page fetch that one path with different filters; a param-blind key had
// them overwriting each other's payload, which is why this read stayed uncached.
describe('cache keys', () => {
  it('separates two fetches of one path that differ only by params', () => {
    const a = cacheKey('/restaurants/r1/orders', { status: 'ready', limit: 25 });
    const b = cacheKey('/restaurants/r1/orders', { status: 'served', limit: 25 });
    expect(a).not.toBe(b);
  });

  it('is stable regardless of the order the params were written in', () => {
    expect(cacheKey('/x', { b: 2, a: 1 })).toBe(cacheKey('/x', { a: 1, b: 2 }));
  });

  it('leaves a paramless read keyed by its bare URL, so entries written before this survive', () => {
    expect(cacheKey('/restaurants/me')).toBe('/restaurants/me');
    expect(cacheKey('/restaurants/me', {})).toBe('/restaurants/me');
    // Empty filters are what "no filter selected" sends — they must not fork the key.
    expect(cacheKey('/restaurants/me', { status: '', q: undefined })).toBe('/restaurants/me');
  });

  it('appends to a URL that already carries a query', () => {
    expect(cacheKey('/x?activeOnly=true', { page: 2 })).toBe('/x?activeOnly=true&page=2');
  });
});
