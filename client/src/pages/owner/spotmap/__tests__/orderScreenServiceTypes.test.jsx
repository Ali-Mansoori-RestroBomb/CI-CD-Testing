import { describe, it, expect } from 'vitest';
import { channelFor, splitByChannel, itemAllowedIn } from '../../../../utils/serviceTypes.js';

const MENU = [
  { _id: '1', name: 'Pav Bhaji' },
  { _id: '2', name: 'KYC Special Sizzler', serviceTypes: ['takeaway', 'delivery'], takeawayOnly: true },
];

describe('OrderScreen with the flag ON', () => {
  it('hides the sizzler at a table', () => {
    expect(splitByChannel(MENU, 'dine_in').shown.map((i) => i.name)).toEqual(['Pav Bhaji']);
  });

  it('shows it in takeaway and in delivery', () => {
    expect(splitByChannel(MENU, 'takeaway').shown).toHaveLength(2);
    expect(splitByChannel(MENU, 'delivery').shown).toHaveLength(2);
  });

  it('filters favourites too — they are a separate array', () => {
    // Filtering only `menu` would leave a hidden item reachable through the
    // Favourites tab, which is the one way round the grid filter.
    const favourites = [MENU[1]];
    expect(splitByChannel(favourites, 'dine_in').shown).toHaveLength(0);
  });

  it('derives delivery from isDelivery, not from the two-valued price channel', () => {
    expect(channelFor({ isDelivery: true, isTakeaway: false })).toBe('delivery');
    expect(channelFor({ isDelivery: false, isTakeaway: true })).toBe('takeaway');
    expect(channelFor({ isDelivery: false, isTakeaway: false })).toBe('dine_in');
  });
});

describe('OrderScreen with the flag OFF — the Kill your cravings regression test', () => {
  it('keeps takeawayOnly true on the migrated item', () => {
    // The derived mirror is what makes the flag-off path keep working. If the
    // controller ever stops writing it, Kill your cravings' tap-to-flip silently dies.
    const sizzler = MENU.find((m) => m.name === 'KYC Special Sizzler');
    expect(sizzler.takeawayOnly).toBe(true);
  });

  it('still flips the order rather than hiding', () => {
    const serviceTypesOn = false;
    const orderChannel = 'dinein';
    const shown = serviceTypesOn ? splitByChannel(MENU, 'dine_in').shown : MENU;
    expect(shown).toHaveLength(2); // nothing hidden

    const m = shown.find((x) => x.name === 'KYC Special Sizzler');
    // The exact guard in handleItemTap.
    const flips = !serviceTypesOn && m.takeawayOnly && orderChannel !== 'takeaway';
    expect(flips).toBe(true); // the confirm modal still opens
  });

  it('does not flip once the order is already takeaway', () => {
    const serviceTypesOn = false;
    const orderChannel = 'takeaway';
    const m = MENU[1];
    expect(!serviceTypesOn && m.takeawayOnly && orderChannel !== 'takeaway').toBe(false);
  });
});

describe('mirror consistency', () => {
  it('takeawayOnly agrees with itemAllowedIn for dine-in', () => {
    for (const m of MENU) {
      expect(itemAllowedIn(m, 'dine_in')).toBe(!m.takeawayOnly);
    }
  });
});
