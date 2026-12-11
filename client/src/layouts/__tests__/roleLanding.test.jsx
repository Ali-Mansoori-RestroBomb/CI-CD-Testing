// Where each role lands after login, and what happens if it reaches a page it
// cannot see (#25).
//
// Reported: "logging in with a Team ID assigned the Manager or Supervisor role
// … blank or non-responsive screen instead of their dashboard."
//
// Cause: OwnerLogin sent every unmatched role to /dashboard, which is
// roles: ['owner','manager'] — so a supervisor got a page the nav hides and
// whose fetches all 403 into swallowed .catch() handlers. An empty screen.

import { describe, it, expect } from 'vitest';
import { buildSidebarGroups, landingPathFor, canSeePath, allNavPaths } from '../OwnerLayout.jsx';

const RESTAURANT = {
  _id: 'r1',
  segment: 'restro',
  plan: { tier: 'growth', isActive: true, features: [] },
  settings: {},
};

describe('landingPathFor', () => {
  it('gives a supervisor a page they can actually open', () => {
    const landing = landingPathFor(RESTAURANT, 'supervisor');
    expect(landing).toBeTruthy();
    expect(canSeePath(RESTAURANT, 'supervisor', landing)).toBe(true);
  });

  it('never lands a supervisor on /dashboard', () => {
    // The exact bug: /dashboard is owner+manager only.
    expect(landingPathFor(RESTAURANT, 'supervisor')).not.toBe('/dashboard');
  });

  it('gives EVERY role a landing page it can see', () => {
    // A role with no landing page is a role that cannot use the product.
    for (const role of ['owner', 'manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant']) {
      const landing = landingPathFor(RESTAURANT, role);
      expect(landing, `${role} has no landing page`).toBeTruthy();
      expect(canSeePath(RESTAURANT, role, landing), `${role} cannot see its own landing ${landing}`).toBe(true);
    }
  });

  it('is derived from the nav, so the two cannot drift apart', () => {
    const groups = buildSidebarGroups(RESTAURANT, 'supervisor');
    expect(landingPathFor(RESTAURANT, 'supervisor')).toBe(groups[0].links[0].to);
  });

  it('returns null when a role can see nothing at all', () => {
    // Better an explicit null the caller handles than a redirect loop.
    expect(landingPathFor(RESTAURANT, 'no-such-role')).toBeNull();
  });
});

describe('canSeePath', () => {
  it('blocks a supervisor from /dashboard', () => {
    expect(canSeePath(RESTAURANT, 'supervisor', '/dashboard')).toBe(false);
  });

  it('allows an owner and a manager on /dashboard', () => {
    expect(canSeePath(RESTAURANT, 'owner', '/dashboard')).toBe(true);
    expect(canSeePath(RESTAURANT, 'manager', '/dashboard')).toBe(true);
  });

  it('allows a supervisor on /orders', () => {
    expect(canSeePath(RESTAURANT, 'supervisor', '/orders')).toBe(true);
  });

  it('leaves UNKNOWN paths alone', () => {
    // Deep routes and sub-pages are not in the nav. Guarding a path we cannot
    // evaluate would lock people out of pages they legitimately reach.
    expect(canSeePath(RESTAURANT, 'supervisor', '/menu/items/abc123')).toBe(true);
    expect(canSeePath(RESTAURANT, 'kitchen', '/some/deep/route')).toBe(true);
  });
});

describe('allNavPaths', () => {
  it('includes the paths the guard needs to police', () => {
    const paths = allNavPaths();
    expect(paths.has('/dashboard')).toBe(true);
    expect(paths.has('/orders')).toBe(true);
  });

  it('includes cafe-specific destinations', () => {
    // /qsr-pos is reached via cafeTo, not `to` — missing it would leave the
    // Fast POS unguarded for roles that cannot use it.
    expect(allNavPaths().has('/qsr-pos')).toBe(true);
  });
});
