// A captain at a cafe logged in and got "No areas enabled" over the top of the
// queue that is the entire point of the role.
//
// Room service is the captain's ONLY nav link, and it carries hideForCafe,
// hideForCloudKitchen and the roomService plan feature. At Sip & Kush — a cafe —
// the sidebar therefore comes back empty. The route guard handled that correctly
// and left them on /captain. The empty-state panel did not: it asked
// `sidebarGroups.length === 0`, which is a different question from "is there
// anywhere this person can go", and rendered over the page.
//
// Both now read one set, which includes the role's own pinned page even when the
// nav hides it.

import { describe, it, expect } from 'vitest';
import { buildSidebarGroups, PINNED_LANDING, EXTRA_ALLOWED_PATHS } from '../OwnerLayout.jsx';

const linksOf = (groups) => groups.flatMap((g) => g.links.map((l) => l.to));

/** The exact set OwnerLayout builds to decide both the bounce and the panel. */
function reachablePaths(restaurant, role, perms) {
  const groups = buildSidebarGroups(restaurant, role, perms);
  const pinned = role === 'supervisor'
    ? ((restaurant?.segment === 'cafe' || restaurant?.segment === 'qsr') ? '/qsr-pos' : '/take-order')
    : PINNED_LANDING[role];
  return new Set([
    ...linksOf(groups),
    ...(EXTRA_ALLOWED_PATHS[role] || []),
    ...(pinned ? [pinned] : []),
  ]);
}

const cafe = { _id: 'r1', segment: 'cafe', plan: { tier: 'enterprise', isActive: true, featureOverrides: { roomService: true } }, settings: {} };
const restro = { _id: 'r2', segment: 'restro', plan: { tier: 'enterprise', isActive: true, featureOverrides: { roomService: true } }, settings: {} };
const cloud = { _id: 'r3', segment: 'cloud_kitchen', plan: { tier: 'enterprise', isActive: true, featureOverrides: { roomService: true } }, settings: {} };
const noRoomService = { _id: 'r4', segment: 'restro', plan: { tier: 'starter', isActive: true, featureOverrides: {} }, settings: {} };

describe('captain at an outlet with no room service in the nav', () => {
  it('has Room service hidden at a cafe, but is no longer left with nothing', () => {
    // Room service is still correctly hidden by segment. What changed is that
    // the captain now also carries the order links, so the sidebar is no longer
    // empty — the original trigger for this bug cannot recur here.
    const paths = linksOf(buildSidebarGroups(cafe, 'captain', null));
    expect(paths).not.toContain('/captain');
    expect(paths.length).toBeGreaterThan(0);
  });

  it('can still reach /captain, so the empty-state must NOT fire', () => {
    // The regression: the panel fired because the SIDEBAR was empty, even
    // though the captain queue was reachable and was where they already were.
    const reachable = reachablePaths(cafe, 'captain', null);
    expect(reachable.has('/captain')).toBe(true);
    expect(reachable.size).toBeGreaterThan(0);
  });

  it('is the same at a cloud kitchen', () => {
    const paths = linksOf(buildSidebarGroups(cloud, 'captain', null));
    expect(paths).not.toContain('/captain');
    // /captain stays REACHABLE even while hidden — that is what stops the panel
    // rendering over the queue, and it must survive the widening.
    expect(reachablePaths(cloud, 'captain', null).has('/captain')).toBe(true);
  });

  it('is the same when the plan has no roomService feature', () => {
    expect(reachablePaths(noRoomService, 'captain', null).has('/captain')).toBe(true);
  });

  it('gets a real sidebar at a restro outlet, unchanged', () => {
    expect(linksOf(buildSidebarGroups(restro, 'captain', null))).toContain('/captain');
  });
});

describe('the empty-state still fires when it genuinely should', () => {
  it('a custom role with no ticks has nowhere to go', () => {
    // No PINNED_LANDING entry, no sidebar links — the panel is the right answer.
    const reachable = reachablePaths(restro, 'custom', []);
    expect(reachable.size).toBe(0);
  });
});

describe('other pinned roles are unaffected', () => {
  it('kitchen keeps its own sidebar link', () => {
    expect(linksOf(buildSidebarGroups(cafe, 'kitchen', null))).toContain('/kitchen');
  });

  it('accountant keeps its report sub-pages', () => {
    const reachable = reachablePaths(restro, 'accountant', null);
    expect(reachable.has('/reports/pnl')).toBe(true);
  });

  it('cashier can reach its landing', () => {
    expect(reachablePaths(cafe, 'cashier', null).has('/tables')).toBe(true);
  });
});

// Captain was widened to cover order taking and orders (owner request, 2026-08-08).
// The nav and the server guards have to agree — when they did not, a cashier's
// Cash Register link bounced straight back and read as a dead button.
describe('captain can take orders and see orders', () => {
  it('gets the POS at a cafe, where room service is hidden', () => {
    const paths = linksOf(buildSidebarGroups(cafe, 'captain', null));
    expect(paths).toContain('/qsr-pos');   // cafeTo swaps /take-order for Fast POS
    expect(paths).toContain('/orders');
  });

  it('gets the spot map and the queue at a restro outlet', () => {
    const paths = linksOf(buildSidebarGroups(restro, 'captain', null));
    expect(paths).toContain('/table-map');
    expect(paths).toContain('/take-order');
    expect(paths).toContain('/orders');
    expect(paths).toContain('/captain');
  });

  it('still cannot reach money or admin', () => {
    // Deliberate: "order taking and orders" was the ask, not settling.
    const paths = linksOf(buildSidebarGroups(restro, 'captain', null));
    expect(paths).not.toContain('/cash-register');
    expect(paths).not.toContain('/expenses');
    expect(paths).not.toContain('/staff');
    expect(paths).not.toContain('/settings');
    expect(paths).not.toContain('/payments');
  });

  it('no longer hits the empty-state at a cafe — it has a real sidebar now', () => {
    expect(linksOf(buildSidebarGroups(cafe, 'captain', null)).length).toBeGreaterThan(0);
  });
});
