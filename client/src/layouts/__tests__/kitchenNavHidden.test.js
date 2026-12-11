// An outlet on printed tickets has no board, so it must not be offered one — not in
// the sidebar and not in the mobile tab bar, which is built from the same filtered list.
import { describe, it, expect } from 'vitest';
import { buildSidebarGroups } from '../OwnerLayout.jsx';

const base = { segment: 'cafe', plan: { tier: 'growth', isActive: true } };
const allPermissions = null; // no per-member module ticks

function kitchenLink(restaurant, role = 'owner') {
  return buildSidebarGroups(restaurant, role, allPermissions)
    .flatMap((g) => g.links)
    .find((l) => l.to === '/kitchen');
}

describe('kitchen nav link', () => {
  it('is present for an outlet that uses a screen', () => {
    expect(kitchenLink({ ...base, settings: { kitchen: { mode: 'kds' } } })).toBeTruthy();
  });

  it('is present when the setting has never been touched', () => {
    expect(kitchenLink({ ...base })).toBeTruthy();
  });

  it('is gone for a printed-tickets outlet', () => {
    expect(kitchenLink({ ...base, settings: { kitchen: { mode: 'kot_only' } } })).toBeUndefined();
  });

  it('is gone for the supervisor too, whose mobile tabs are built from this list', () => {
    expect(kitchenLink({ ...base, settings: { kitchen: { mode: 'kot_only' } } }, 'supervisor'))
      .toBeUndefined();
  });

  it('leaves every other link alone', () => {
    const on = buildSidebarGroups({ ...base }, 'owner', allPermissions)
      .flatMap((g) => g.links).map((l) => l.to);
    const off = buildSidebarGroups({ ...base, settings: { kitchen: { mode: 'kot_only' } } }, 'owner', allPermissions)
      .flatMap((g) => g.links).map((l) => l.to);
    expect(off).toEqual(on.filter((to) => to !== '/kitchen'));
  });
});
