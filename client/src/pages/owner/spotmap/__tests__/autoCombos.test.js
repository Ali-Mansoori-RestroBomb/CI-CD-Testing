import { describe, it, expect } from 'vitest';
import { resolveAutoCombos } from '../autoCombos.js';

// Parity fixtures — identical expectations to
// server/src/services/autoCombos.test.js (keep the two in lockstep).
const PIZZA = { tomato: 't', corn: 'c', caps: 'p', onion: 'o' };
const fourPizza = { _id: 'combo4pizza', label: '4 Pizza Combo (6") @ ₹299', comboPrice: 299,
  comboItems: [{ itemId: PIZZA.tomato, qty: 1 }, { itemId: PIZZA.corn, qty: 1 }, { itemId: PIZZA.caps, qty: 1 }, { itemId: PIZZA.onion, qty: 1 }] };
const onionCorn = { _id: 'comboOC', label: 'Onion + Corn Pizza @ ₹149', comboPrice: 149,
  comboItems: [{ itemId: PIZZA.onion, qty: 1 }, { itemId: PIZZA.corn, qty: 1 }] };
const burgerCombo = { _id: 'comboBFC', label: 'Burger + Fries + Coke @ ₹149', comboPrice: 149,
  comboItems: [{ itemId: 'burger', qty: 1 }, { itemId: 'fries', qty: 1 }, { itemId: 'coke', qty: 1 }] };
const coffeeMomos = { _id: 'comboCM', label: 'Cold Coffee + Fried Momos @ ₹149', comboPrice: 149,
  comboItems: [{ itemId: 'coffee', qty: 1 }, { itemId: 'momos', qty: 1 }] };

describe('resolveAutoCombos (client mirror)', () => {
  it('applies a single beneficial combo', () => {
    const items = [
      { menuItemId: PIZZA.tomato, price: 110, quantity: 1 },
      { menuItemId: PIZZA.corn, price: 110, quantity: 1 },
      { menuItemId: PIZZA.caps, price: 110, quantity: 1 },
      { menuItemId: PIZZA.onion, price: 110, quantity: 1 },
    ];
    const { appliedCombos, totalDiscount } = resolveAutoCombos([fourPizza], items);
    expect(appliedCombos.length).toBe(1);
    expect(appliedCombos[0].discountAmount).toBe(141);
    expect(appliedCombos[0].sets).toBe(1);
    expect(totalDiscount).toBe(141);
  });

  it('resolves overlap: 4-pizza beats onion+corn', () => {
    const items = [
      { menuItemId: PIZZA.tomato, price: 110, quantity: 1 },
      { menuItemId: PIZZA.corn, price: 110, quantity: 1 },
      { menuItemId: PIZZA.caps, price: 110, quantity: 1 },
      { menuItemId: PIZZA.onion, price: 110, quantity: 1 },
    ];
    const { appliedCombos, totalDiscount } = resolveAutoCombos([onionCorn, fourPizza], items);
    expect(appliedCombos.length).toBe(1);
    expect(appliedCombos[0].offerId).toBe('combo4pizza');
    expect(totalDiscount).toBe(141);
  });

  it('stacks disjoint combos (the 9 Teas cart)', () => {
    const items = [
      { menuItemId: 'coffee', price: 49, quantity: 1 },
      { menuItemId: 'momos', price: 99, quantity: 1 },
      { menuItemId: PIZZA.tomato, price: 110, quantity: 1 },
      { menuItemId: PIZZA.corn, price: 110, quantity: 1 },
      { menuItemId: PIZZA.caps, price: 110, quantity: 1 },
      { menuItemId: PIZZA.onion, price: 110, quantity: 1 },
      { menuItemId: 'burger', price: 70, quantity: 1 },
      { menuItemId: 'fries', price: 90, quantity: 1 },
      { menuItemId: 'coke', price: 35, quantity: 1 },
    ];
    const { appliedCombos, totalDiscount } = resolveAutoCombos([coffeeMomos, fourPizza, burgerCombo], items);
    const byId = Object.fromEntries(appliedCombos.map((c) => [c.offerId, c]));
    expect(byId.combo4pizza.discountAmount).toBe(141);
    expect(byId.comboBFC.discountAmount).toBe(46);
    expect(byId.comboCM).toBeUndefined();
    expect(totalDiscount).toBe(187);
  });

  it('skips non-beneficial combos', () => {
    const items = [
      { menuItemId: 'coffee', price: 49, quantity: 1 },
      { menuItemId: 'momos', price: 99, quantity: 1 },
    ];
    const { appliedCombos, totalDiscount } = resolveAutoCombos([coffeeMomos], items);
    expect(appliedCombos.length).toBe(0);
    expect(totalDiscount).toBe(0);
  });

  it('applies multiple sets of the same combo', () => {
    const items = [
      { menuItemId: 'burger', price: 70, quantity: 2 },
      { menuItemId: 'fries', price: 90, quantity: 2 },
      { menuItemId: 'coke', price: 35, quantity: 2 },
    ];
    const { appliedCombos, totalDiscount } = resolveAutoCombos([burgerCombo], items);
    expect(appliedCombos[0].sets).toBe(2);
    expect(appliedCombos[0].discountAmount).toBe(92);
    expect(totalDiscount).toBe(92);
  });

  it('returns empty for empty inputs', () => {
    expect(resolveAutoCombos([], [])).toEqual({ appliedCombos: [], totalDiscount: 0 });
    expect(resolveAutoCombos(null, null)).toEqual({ appliedCombos: [], totalDiscount: 0 });
  });
});
