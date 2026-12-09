import { describe, it, expect } from 'vitest';
import { resolveMenuItem } from '../resolveMenuItem.js';

const muffin = {
  _id: '665f0000000000000000a001',
  name: 'Blueberry Muffin',
  price: 140,
  variantType: 'zone',
  priceVariants: [
    { key: 'ac', label: 'AC', price: 150 },
    { key: 'non_ac', label: 'Non-AC', price: 140 },
  ],
};
const menuItems = [muffin, { _id: '665f0000000000000000a002', name: 'Earl Grey', price: 120 }];

describe('resolveMenuItem', () => {
  it('maps an upsell suggestion (menuItemId, no _id) to its menu item', () => {
    // /upsell/pairings and /upsell/checkout return { menuItemId, name, price } —
    // no _id — and addToCart used to read only _id, so the cart line was posted
    // with menuItemId: undefined and the whole order bounced (#310).
    const suggestion = { menuItemId: muffin._id, name: 'Blueberry Muffin', price: 140 };
    expect(resolveMenuItem(suggestion, menuItems)).toBe(muffin);
  });

  it('keeps zone/variant data so the table zone price can apply', () => {
    const resolved = resolveMenuItem({ menuItemId: muffin._id, name: 'x', price: 1 }, menuItems);
    expect(resolved.variantType).toBe('zone');
    expect(resolved.priceVariants).toHaveLength(2);
  });

  it('returns the full menu item for an ordinary menu item', () => {
    expect(resolveMenuItem({ _id: muffin._id, name: 'Blueberry Muffin' }, menuItems)).toBe(muffin);
  });

  it('matches ObjectId-like ids by string', () => {
    const oid = { toString: () => muffin._id };
    expect(resolveMenuItem({ menuItemId: oid }, menuItems)).toBe(muffin);
  });

  it('falls back to the given item, with _id filled, when the menu is not loaded', () => {
    const resolved = resolveMenuItem({ menuItemId: 'abc', name: 'Pancakes', price: 220 }, []);
    expect(resolved).toEqual({ menuItemId: 'abc', name: 'Pancakes', price: 220, _id: 'abc' });
  });

  it('returns null when the item carries no id at all', () => {
    expect(resolveMenuItem({ name: 'Ghost', price: 0 }, menuItems)).toBeNull();
    expect(resolveMenuItem(null, menuItems)).toBeNull();
  });
});
