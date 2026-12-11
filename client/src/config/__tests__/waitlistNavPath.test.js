import { describe, it, expect } from 'vitest';
import { canAccessNavPath, MODULE_NAV_PATHS } from '../modules.js';

/**
 * /waitlist must be mapped to a module, not left to the fail-open branch.
 *
 * An unmapped path is waved through for a built-in role but HIDDEN for a
 * from-scratch custom role (strict: true) — so an owner could tick the orders
 * box and the member would still never see the tab, with no way to grant it.
 * That is the exact trap the `ops: ['/ops']` comment in modules.js records.
 */
describe('waitlist nav path mapping', () => {
  it('is filed under the orders module', () => {
    expect(MODULE_NAV_PATHS.orders).toContain('/waitlist');
  });

  it('is visible to a custom role granted orders, in strict mode', () => {
    expect(canAccessNavPath(['orders'], '/waitlist', { strict: true })).toBe(true);
  });

  it('is visible to a custom role granted only the waitlist segment', () => {
    expect(canAccessNavPath(['orders:waitlist'], '/waitlist', { strict: true })).toBe(true);
  });

  it('is hidden from a custom role without orders', () => {
    expect(canAccessNavPath(['menu', 'reports'], '/waitlist', { strict: true })).toBe(false);
  });

  it('stays visible to a built-in role that has orders', () => {
    expect(canAccessNavPath(['orders'], '/waitlist')).toBe(true);
  });
});
