// The Ops tab is a new feature (restaurant-operations, task-7): it ships OFF
// everywhere and gets switched on per outlet via `Restaurant.flags.ops`, same
// house rule as every other new feature (see CLAUDE.md's flag-gate-new-features
// convention). The server already 404s every /ops/* route when the flag is
// unset (see ops.routes.js's requireOpsFlag) — a visible nav link the flag
// then hides the destination for would read as a broken product, so the nav
// link needs its own gate, independent of the plan-feature system.
import { describe, it, expect } from 'vitest';
import { buildSidebarGroups, landingPathFor } from '../OwnerLayout.jsx';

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

// task-7 review, Important 3: an accountant has no other link in the Live
// section. Before `notLanding` existed, flipping flags.ops ON gave Live its
// first-ever link for that role — moving it from group[0] (previously
// Business, since Live had vanished with zero links) to itself, and
// `landingPathFor` (`groups[0].links[0].to`) silently relocated the
// accountant's home screen from /reports to /ops the moment a per-outlet
// pilot flag turned on. A flag meant to be invisible until switched on must
// not move anyone's landing page as a side effect of being switched on.
describe('Ops flag — landing path stability', () => {
  const restaurant = (opsOn, extra = {}) => ({
    segment: 'restro',
    plan: { tier: 'growth', isActive: true },
    ...extra,
    ...(opsOn ? { flags: { ...extra.flags, ops: true } } : {}),
  });

  it('leaves every role landing on the same page whether the flag is off or on', () => {
    for (const role of ['owner', 'manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant']) {
      const off = landingPathFor(restaurant(false), role);
      const on = landingPathFor(restaurant(true), role);
      expect(on, `role "${role}" landing changed when the ops flag turned on (was "${off}", now "${on}")`).toBe(off);
    }
  });

  it('does the same for a cafe outlet, whose Live section is shaped differently', () => {
    for (const role of ['owner', 'manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant']) {
      const off = landingPathFor(restaurant(false, { segment: 'cafe' }), role);
      const on = landingPathFor(restaurant(true, { segment: 'cafe' }), role);
      expect(on, `cafe role "${role}" landing changed when the ops flag turned on`).toBe(off);
    }
  });

  it('an accountant never lands on /ops itself, flag on or off', () => {
    expect(landingPathFor(restaurant(false), 'accountant')).not.toBe('/ops');
    expect(landingPathFor(restaurant(true), 'accountant')).not.toBe('/ops');
  });

  it('the Ops link is still visible and reachable for an accountant once flagged on, even though it is never the landing page', () => {
    const restaurantOn = restaurant(true);
    expect(opsLink(restaurantOn, 'accountant')).toBeTruthy();
    expect(landingPathFor(restaurantOn, 'accountant')).not.toBe('/ops');
  });
});
