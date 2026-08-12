// The Ops tab is a new feature (restaurant-operations, task-7): it ships OFF
// everywhere and gets switched on per outlet via `Restaurant.flags.ops`, same
// house rule as every other new feature (see CLAUDE.md's flag-gate-new-features
// convention). The server already 404s every /ops/* route when the flag is
// unset (see ops.routes.js's requireOpsFlag) — a visible nav link the flag
// then hides the destination for would read as a broken product, so the nav
// link needs its own gate, independent of the plan-feature system.
import { describe, it, expect } from 'vitest';
import { buildSidebarGroups } from '../OwnerLayout.jsx';

function opsLink(restaurant, role = 'owner') {
  return buildSidebarGroups(restaurant, role)
    .flatMap((g) => g.links)
    .find((l) => l.to === '/ops');
}

describe('Ops nav link — flag gate', () => {
  it('is absent when flags.ops is unset', () => {
    expect(opsLink({ segment: 'restro', plan: { tier: 'growth', isActive: true } })).toBeUndefined();
  });

  it('is absent when flags.ops is explicitly false', () => {
    expect(opsLink({ segment: 'restro', plan: { tier: 'growth', isActive: true }, flags: { ops: false } })).toBeUndefined();
  });

  it('is present when flags.ops is true', () => {
    expect(opsLink({ segment: 'restro', plan: { tier: 'growth', isActive: true }, flags: { ops: true } })).toBeTruthy();
  });

  it('reaches every role requireOpsAccess admits on the server, once flagged on', () => {
    const restaurant = { segment: 'restro', plan: { tier: 'growth', isActive: true }, flags: { ops: true } };
    // Mirrors server/src/middleware/auth.middleware.js's requireOpsAccess role list.
    for (const role of ['owner', 'manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant']) {
      expect(opsLink(restaurant, role), `role "${role}" should see the Ops link`).toBeTruthy();
    }
  });

  it('leaves every other link alone when the flag flips on', () => {
    const off = buildSidebarGroups({ segment: 'restro', plan: { tier: 'growth', isActive: true } }, 'owner')
      .flatMap((g) => g.links).map((l) => l.to);
    const on = buildSidebarGroups({ segment: 'restro', plan: { tier: 'growth', isActive: true }, flags: { ops: true } }, 'owner')
      .flatMap((g) => g.links).map((l) => l.to);
    expect(on).toEqual([...off.slice(0, off.indexOf('/cash-register') + 1), '/ops', ...off.slice(off.indexOf('/cash-register') + 1)]);
  });
});
