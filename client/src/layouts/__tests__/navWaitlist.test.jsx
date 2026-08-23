import { describe, it, expect } from 'vitest';
import { buildSidebarGroups } from '../OwnerLayout.jsx';

/**
 * The waitlist queue has only ever lived inside Table map, which is `hideForCafe`.
 * So a cafe on Growth+ carried the `waitlist` plan feature with no way to reach it.
 * The standalone /waitlist link fixes that — behind the `cafeWaitlist` flag, which
 * ships off everywhere and is switched on per outlet.
 */
const cafe = ({ flags, tier = 'growth' } = {}) => ({
  _id: 'r1',
  segment: 'cafe',
  plan: { tier, isActive: true },
  ...(flags ? { flags } : {}),
});

const allLinks = (r, role = 'owner') =>
  buildSidebarGroups(r, role).flatMap((g) => g.links);

const hasWaitlist = (r, role = 'owner') => allLinks(r, role).some((l) => l.to === '/waitlist');

describe('OwnerLayout — standalone Waitlist link', () => {
  it('shows Waitlist on a cafe with the flag on', () => {
    expect(hasWaitlist(cafe({ flags: { cafeWaitlist: true } }))).toBe(true);
  });

  it('hides Waitlist when the flag is off — ships dark', () => {
    expect(hasWaitlist(cafe({ flags: { cafeWaitlist: false } }))).toBe(false);
  });

  it('hides Waitlist for a store that has never heard of the flag', () => {
    expect(hasWaitlist(cafe())).toBe(false);
  });

  it('hides Waitlist below Growth even with the flag on', () => {
    // waitlist is a Growth+ plan feature; the flag must not smuggle past the tier.
    expect(hasWaitlist(cafe({ flags: { cafeWaitlist: true }, tier: 'starter' }))).toBe(false);
  });

  it('is not cafe-only — a restro with the flag can have it too', () => {
    const restro = { _id: 'r2', segment: 'restro', plan: { tier: 'growth', isActive: true }, flags: { cafeWaitlist: true } };
    expect(hasWaitlist(restro)).toBe(true);
  });

  it('is labelled Waitlist', () => {
    const link = allLinks(cafe({ flags: { cafeWaitlist: true } })).find((l) => l.to === '/waitlist');
    expect(link.label).toBe('Waitlist');
  });

  it('is hidden from the kitchen role', () => {
    expect(hasWaitlist(cafe({ flags: { cafeWaitlist: true } }), 'kitchen')).toBe(false);
  });

  it('is visible to a cashier, who works the counter', () => {
    expect(hasWaitlist(cafe({ flags: { cafeWaitlist: true } }), 'cashier')).toBe(true);
  });
});
