import { describe, it, expect, vi } from 'vitest';

// The interceptor module pulls in the offline stack and zustand stores; the rule
// itself is a pure predicate, so import just that.
vi.mock('../../services/inventoryUnlock.js', () => ({ installInventoryUnlock: () => {} }));
vi.mock('../../services/offlineCache.js', () => ({
  isCacheableGet: () => false, cacheReadResponse: () => {}, readCache: async () => null,
}));
vi.mock('../../services/offlineOutbox.js', () => ({ matchQueueable: () => null, queueWrite: async () => ({}) }));

import { isAuthAnswer401 } from '../axiosInstance.js';

describe('a 401 that is an answer, not an expired session', () => {
  it('exempts the login attempt itself', () => {
    // The bug: a wrong password 401s by design, the global handler read that as
    // a dead session, called logout() and set window.location — reloading the
    // page and destroying the error message the user needed to read. A typo
    // looked like the app falling over.
    expect(isAuthAnswer401('/auth/login')).toBe(true);
  });

  it('exempts the superadmin login', () => {
    expect(isAuthAnswer401('/auth/superadmin/login')).toBe(true);
  });

  it('exempts the password-reset flow', () => {
    // A wrong or expired OTP 401s. Reloading there would lose the code they
    // just typed and the email they entered on the step before.
    expect(isAuthAnswer401('/auth/forgot-password')).toBe(true);
    expect(isAuthAnswer401('/auth/reset-password')).toBe(true);
  });

  it('still exempts the bootstrap calls it always did', () => {
    expect(isAuthAnswer401('/auth/me')).toBe(true);
    expect(isAuthAnswer401('/sessions/logout')).toBe(true);
  });

  it('does NOT exempt an ordinary request — a dead session must still log out', () => {
    // The behaviour this handler exists for: a token expiring mid-shift should
    // bounce to the login screen, not leave a half-dead app.
    expect(isAuthAnswer401('/restaurants/r1/orders')).toBe(false);
    expect(isAuthAnswer401('/restaurants/r1/menu/items')).toBe(false);
    expect(isAuthAnswer401('/restaurants/me')).toBe(false);
  });

  it('matches on a full URL with a query string', () => {
    expect(isAuthAnswer401('/auth/login?next=%2Fdashboard')).toBe(true);
    expect(isAuthAnswer401('/restaurants/r1/orders?scope=counter')).toBe(false);
  });

  it('handles a missing url without throwing', () => {
    expect(isAuthAnswer401()).toBe(false);
    expect(isAuthAnswer401('')).toBe(false);
  });
});
