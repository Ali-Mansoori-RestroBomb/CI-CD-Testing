import { describe, it, expect } from 'vitest';
import { buildSidebarGroups } from '../OwnerLayout.jsx';

/**
 * B7.2 (#215): a Chotu section, right after Live.
 *
 * Right after Live because that is when you look at him — during service, not when
 * reviewing the business. And behind the per-outlet flag, so every store that does
 * not have Chotu sees no empty section where one used to be.
 */
const store = (flags = {}, extra = {}) => ({
  _id: 'r1',
  segment: 'restro',
  plan: { tier: 'growth', isActive: true, featureOverrides: { brainAsk: true } },
  flags,
  ...extra,
});

const sections = (r, role = 'owner') => buildSidebarGroups(r, role).map((g) => g.section);
const chotuLinks = (r, role = 'owner') =>
  buildSidebarGroups(r, role).find((g) => g.section === 'Chotu')?.links ?? [];

describe('OwnerLayout — the Chotu section', () => {
  it('appears for a store with the flag on', () => {
    expect(sections(store({ chotuNotes: true }))).toContain('Chotu');
    expect(chotuLinks(store({ chotuNotes: true })).map((l) => l.to)).toContain('/chotu');
  });

  it('sits immediately after Live', () => {
    const order = sections(store({ chotuNotes: true }));
    expect(order.indexOf('Chotu')).toBe(order.indexOf('Live') + 1);
  });

  it('is absent for a store without the flag — no empty section', () => {
    expect(sections(store({ chotuNotes: false }))).not.toContain('Chotu');
    expect(sections(store())).not.toContain('Chotu');
  });

  it('is for the owner and the manager, nobody else', () => {
    const on = store({ chotuNotes: true });
    expect(chotuLinks(on, 'owner').some((l) => l.to === '/chotu')).toBe(true);
    expect(chotuLinks(on, 'manager').some((l) => l.to === '/chotu')).toBe(true);
    for (const role of ['captain', 'cashier', 'kitchen', 'supervisor']) {
      expect(chotuLinks(on, role).some((l) => l.to === '/chotu'), role).toBe(false);
    }
  });

  it('leaves the old Brain page reachable, so no existing link dies', () => {
    const groups = buildSidebarGroups(store({ chotuNotes: true }), 'owner');
    const everyLink = groups.flatMap((g) => g.links).map((l) => l.to);
    expect(everyLink).toContain('/brain');
  });
});
