// offerCartLines — turning an offers-strip card into cart additions.
import { describe, it, expect } from 'vitest';
import { offerCartLines } from '../offerToCart.js';

const BURGER = { _id: 'i1', name: 'Burger', price: 70, priceVariants: [], modifierGroups: [] };
const FRIES = { _id: 'i2', name: 'Fries', price: 90 };
const MENU = [BURGER, FRIES];

const combo = {
  id: 'o1', kind: 'combo', label: 'Burger + Fries', price: 200, available: true,
  items: [{ menuItemId: 'i1', name: 'Burger', qty: 1 }, { menuItemId: 'i2', name: 'Fries', qty: 2 }],
};

describe('offerCartLines', () => {
  it('resolves each line to the full menu row, not the trimmed offer item', () => {
    const lines = offerCartLines(combo, MENU);
    expect(lines).toHaveLength(2);
    // The full row carries priceVariants/modifierGroups, which addToCart needs to
    // price the line the same way the dish card would.
    expect(lines[0].item).toBe(BURGER);
    expect(lines[1].item).toBe(FRIES);
  });

  it('carries the quantity each combo line requires', () => {
    const lines = offerCartLines(combo, MENU);
    expect(lines.map((l) => l.qty)).toEqual([1, 2]);
  });

  it('defaults a missing qty to 1', () => {
    const offer = { ...combo, items: [{ menuItemId: 'i1', name: 'Burger' }] };
    expect(offerCartLines(offer, MENU)[0].qty).toBe(1);
  });

  it('adds nothing when a combo dish is missing from the menu', () => {
    // A partial combo does not unlock the combo price — the customer would pay
    // full price for a random subset and wonder where the deal went.
    expect(offerCartLines(combo, [BURGER])).toEqual([]);
  });

  it('adds nothing for a promo-code card', () => {
    expect(offerCartLines({ id: 'o3', kind: 'code', code: 'TEN', items: [] }, MENU)).toEqual([]);
  });

  it('adds nothing for an unavailable offer', () => {
    expect(offerCartLines({ ...combo, available: false }, MENU)).toEqual([]);
  });

  it('handles a null offer without throwing', () => {
    expect(offerCartLines(null, MENU)).toEqual([]);
  });
});
