import { describe, it, expect } from 'vitest';
import {
  itemAllowedIn, channelFor, splitByChannel, hiddenHint,
  blockedNames, blockedMessage, restrictionBadge,
} from '../serviceTypes.js';

describe('itemAllowedIn', () => {
  it('allows an item with no serviceTypes anywhere — the no-regression rule', () => {
    expect(itemAllowedIn({ name: 'Pav Bhaji' }, 'dine_in')).toBe(true);
    expect(itemAllowedIn({ name: 'Pav Bhaji' }, 'takeaway')).toBe(true);
    expect(itemAllowedIn({ name: 'Pav Bhaji' }, 'delivery')).toBe(true);
  });

  it('treats an empty array as unrestricted rather than as nothing', () => {
    expect(itemAllowedIn({ serviceTypes: [] }, 'dine_in')).toBe(true);
  });

  it('honours a subset', () => {
    const sizzler = { serviceTypes: ['takeaway', 'delivery'] };
    expect(itemAllowedIn(sizzler, 'dine_in')).toBe(false);
    expect(itemAllowedIn(sizzler, 'takeaway')).toBe(true);
    expect(itemAllowedIn(sizzler, 'delivery')).toBe(true);
  });

  it('survives a null item', () => {
    expect(itemAllowedIn(null, 'dine_in')).toBe(true);
  });
});

describe('channelFor', () => {
  it('puts delivery ahead of takeaway', () => {
    // Fast POS can hold isTakeaway true from a previous punch while the user
    // switches to Delivery; delivery has to win or the filter is wrong.
    expect(channelFor({ isDelivery: true, isTakeaway: true })).toBe('delivery');
  });

  it('maps the rest', () => {
    expect(channelFor({ isDelivery: false, isTakeaway: true })).toBe('takeaway');
    expect(channelFor({ isDelivery: false, isTakeaway: false })).toBe('dine_in');
    expect(channelFor({})).toBe('dine_in');
  });
});

describe('splitByChannel', () => {
  const menu = [
    { _id: '1', name: 'Pav Bhaji' },
    { _id: '2', name: 'Sizzler', serviceTypes: ['takeaway', 'delivery'] },
    { _id: '3', name: 'Thali', serviceTypes: ['dine_in'] },
  ];

  it('splits for dine-in', () => {
    const { shown, hidden } = splitByChannel(menu, 'dine_in');
    expect(shown.map((i) => i.name)).toEqual(['Pav Bhaji', 'Thali']);
    expect(hidden.map((i) => i.name)).toEqual(['Sizzler']);
  });

  it('splits for takeaway', () => {
    const { shown, hidden } = splitByChannel(menu, 'takeaway');
    expect(shown.map((i) => i.name)).toEqual(['Pav Bhaji', 'Sizzler']);
    expect(hidden.map((i) => i.name)).toEqual(['Thali']);
  });

  it('handles an empty list and a null list', () => {
    expect(splitByChannel([], 'dine_in')).toEqual({ shown: [], hidden: [] });
    expect(splitByChannel(null, 'dine_in')).toEqual({ shown: [], hidden: [] });
  });
});

describe('hiddenHint', () => {
  it('says nothing when nothing is hidden', () => {
    expect(hiddenHint(0, 'takeaway')).toBe('');
  });

  it('describes the CURRENT channel, not the item setting', () => {
    // In Takeaway mode the hidden items are precisely the ones that are NOT
    // takeaway, so "3 items are takeaway-only" would be exactly backwards.
    expect(hiddenHint(3, 'takeaway')).toBe('3 items are not available for takeaway');
    expect(hiddenHint(3, 'dine_in')).toBe('3 items are not available for dine-in');
    expect(hiddenHint(3, 'delivery')).toBe('3 items are not available for delivery');
  });

  it('uses the singular for one', () => {
    expect(hiddenHint(1, 'takeaway')).toBe('1 item is not available for takeaway');
  });
});

describe('blockedNames and blockedMessage', () => {
  const menuById = new Map([
    ['1', { _id: '1', name: 'Pav Bhaji' }],
    ['3', { _id: '3', name: 'Thali', serviceTypes: ['dine_in'] }],
    ['4', { _id: '4', name: 'Lassi', serviceTypes: ['dine_in'] }],
  ]);

  it('finds nothing when the cart fits the channel', () => {
    expect(blockedNames([{ menuItemId: '1' }], menuById, 'takeaway')).toEqual([]);
  });

  it('names the offending line', () => {
    expect(blockedNames([{ menuItemId: '1' }, { menuItemId: '3' }], menuById, 'takeaway'))
      .toEqual(['Thali']);
  });

  it('ignores a cart line whose item is not in the menu map', () => {
    expect(blockedNames([{ menuItemId: 'gone' }], menuById, 'takeaway')).toEqual([]);
  });

  it('phrases one item without claiming which restriction it has', () => {
    // "Thali is dine-in only" would be wrong for an item that is dine-in AND
    // delivery but not takeaway. Naming the channel we are switching TO is
    // always true.
    expect(blockedMessage(['Thali'], 'takeaway'))
      .toBe('Thali cannot be sold as Takeaway — remove it to switch.');
  });

  it('collapses several', () => {
    expect(blockedMessage(['Thali', 'Lassi', 'Kulfi'], 'takeaway'))
      .toBe('Thali and 2 others cannot be sold as Takeaway — remove them to switch.');
  });

  it('is empty when nothing is blocked', () => {
    expect(blockedMessage([], 'takeaway')).toBe('');
  });
});

describe('restrictionBadge', () => {
  it('is empty when unrestricted', () => {
    expect(restrictionBadge(undefined)).toBe('');
    expect(restrictionBadge([])).toBe('');
    expect(restrictionBadge(['dine_in', 'takeaway', 'delivery'])).toBe('');
  });

  it('names the single channel', () => {
    expect(restrictionBadge(['takeaway'])).toBe('Takeaway only');
    expect(restrictionBadge(['dine_in'])).toBe('Dine-in only');
    expect(restrictionBadge(['delivery'])).toBe('Delivery only');
  });

  it('names the EXCLUDED channel when two are on', () => {
    // "2 channels" would tell the owner nothing about which two.
    expect(restrictionBadge(['takeaway', 'delivery'])).toBe('No dine-in');
    expect(restrictionBadge(['dine_in', 'takeaway'])).toBe('No delivery');
    expect(restrictionBadge(['dine_in', 'delivery'])).toBe('No takeaway');
  });
});
