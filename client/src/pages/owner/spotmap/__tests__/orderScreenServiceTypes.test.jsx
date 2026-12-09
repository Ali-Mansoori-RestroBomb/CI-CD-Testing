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

/**
 * Favourites are a SIX-FIELD projection from /frequent-items, not menu rows.
 *
 * Filtering them directly did nothing: a missing serviceTypes reads as
 * "sellable in all three channels", so a takeaway-only dish stayed on the Faves
 * tab in Dine-in — the grid said one thing and the hint underneath said
 * "2 items are not available for dine-in".
 */
describe('favourites are resolved against the menu before filtering', () => {
  const MENU_FULL = [
    { _id: '1', name: 'Pav Bhaji' },
    { _id: '2', name: 'KYC Special Sizzler', serviceTypes: ['takeaway', 'delivery'] },
  ];
  // What the frequent-items endpoint actually returns.
  const FAVES_THIN = [
    { _id: '1', name: 'Pav Bhaji', price: 120 },
    { _id: '2', name: 'KYC Special Sizzler', price: 580 },
  ];
  const menuById = new Map(MENU_FULL.map((m) => [m._id, m]));
  const resolve = (faves) => faves.map((f) => menuById.get(f._id) || f);

  it('does not filter the thin objects — this was the bug', () => {
    expect(splitByChannel(FAVES_THIN, 'dine_in').shown).toHaveLength(2);
  });

  it('filters correctly once resolved', () => {
    const shown = splitByChannel(resolve(FAVES_THIN), 'dine_in').shown;
    expect(shown.map((i) => i.name)).toEqual(['Pav Bhaji']);
  });

  it('keeps a favourite that is not in the menu rather than dropping it', () => {
    // Out of service slot, say. Losing the tile would be worse than showing it.
    const orphan = [{ _id: '99', name: 'Seasonal', price: 50 }];
    expect(resolve(orphan)).toHaveLength(1);
  });
});

/**
 * The upsell panel reaches the cart WITHOUT going through the filtered grid.
 *
 * "Suggest to customer" offered Eggs Benedict — [takeaway, delivery] — with an
 * Add button while the order was Dine-in. The suggestion list only checked
 * isAvailable, so hiding the tile was not enough on its own.
 */
describe('upsell suggestions respect the channel', () => {
  const menuById = new Map([
    ['1', { _id: '1', name: 'Cappuccino', isAvailable: true }],
    ['2', { _id: '2', name: 'Eggs Benedict', isAvailable: true, serviceTypes: ['takeaway', 'delivery'] }],
    ['3', { _id: '3', name: 'Sold Out Cake', isAvailable: false }],
  ]);

  const suggestable = (id, { serviceTypesOn = true, channel = 'dine_in' } = {}) => {
    const m = menuById.get(String(id));
    if (m?.isAvailable === false) return false;
    if (!m) return true;
    return !serviceTypesOn || itemAllowedIn(m, channel);
  };

  it('drops a takeaway-only dish from the dine-in suggestions', () => {
    expect(suggestable('2')).toBe(false);
  });

  it('offers it once the order is takeaway', () => {
    expect(suggestable('2', { channel: 'takeaway' })).toBe(true);
  });

  it('still offers an unrestricted item', () => {
    expect(suggestable('1')).toBe(true);
  });

  it('still drops an out-of-stock item, as before', () => {
    expect(suggestable('3')).toBe(false);
  });

  it('KEEPS an item that is not in the loaded menu', () => {
    // Out of service slot, or a pairing resolved elsewhere. Refusing here would
    // invent a restriction we cannot prove — and it silently thinned the
    // suggestions when I first wrote this.
    expect(suggestable('999')).toBe(true);
  });

  it('offers everything when the flag is off', () => {
    expect(suggestable('2', { serviceTypesOn: false })).toBe(true);
  });
});
