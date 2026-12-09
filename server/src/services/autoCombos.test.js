import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveAutoCombos } from './offer.service.js';

// Item ids as plain strings (allocator stringifies internally)
const PIZZA = { tomato: 't', corn: 'c', caps: 'p', onion: 'o' };
const fourPizza = { _id: 'combo4pizza', label: '4 Pizza Combo (6") @ ₹299', comboPrice: 299,
  comboItems: [{ itemId: PIZZA.tomato, qty: 1 }, { itemId: PIZZA.corn, qty: 1 }, { itemId: PIZZA.caps, qty: 1 }, { itemId: PIZZA.onion, qty: 1 }] };
const onionCorn = { _id: 'comboOC', label: 'Onion + Corn Pizza @ ₹149', comboPrice: 149,
  comboItems: [{ itemId: PIZZA.onion, qty: 1 }, { itemId: PIZZA.corn, qty: 1 }] };
const burgerCombo = { _id: 'comboBFC', label: 'Burger + Fries + Coke @ ₹149', comboPrice: 149,
  comboItems: [{ itemId: 'burger', qty: 1 }, { itemId: 'fries', qty: 1 }, { itemId: 'coke', qty: 1 }] };
const coffeeMomos = { _id: 'comboCM', label: 'Cold Coffee + Fried Momos @ ₹149', comboPrice: 149,
  comboItems: [{ itemId: 'coffee', qty: 1 }, { itemId: 'momos', qty: 1 }] };

describe('resolveAutoCombos', () => {
  it('applies a single beneficial combo', () => {
    const items = [
      { menuItemId: PIZZA.tomato, price: 110, quantity: 1 },
      { menuItemId: PIZZA.corn, price: 110, quantity: 1 },
      { menuItemId: PIZZA.caps, price: 110, quantity: 1 },
      { menuItemId: PIZZA.onion, price: 110, quantity: 1 },
    ];
    const { appliedCombos, totalDiscount } = resolveAutoCombos([fourPizza], items);
    assert.equal(appliedCombos.length, 1);
    assert.equal(appliedCombos[0].discountAmount, 141); // 440 - 299
    assert.equal(appliedCombos[0].sets, 1);
    assert.equal(totalDiscount, 141);
  });

  it('resolves overlap: 4-pizza beats onion+corn for shared pizzas', () => {
    const items = [
      { menuItemId: PIZZA.tomato, price: 110, quantity: 1 },
      { menuItemId: PIZZA.corn, price: 110, quantity: 1 },
      { menuItemId: PIZZA.caps, price: 110, quantity: 1 },
      { menuItemId: PIZZA.onion, price: 110, quantity: 1 },
    ];
    const { appliedCombos, totalDiscount } = resolveAutoCombos([onionCorn, fourPizza], items);
    // Only 4-pizza can form (uses all 4); onion+corn has nothing left.
    assert.equal(appliedCombos.length, 1);
    assert.equal(appliedCombos[0].offerId, 'combo4pizza');
    assert.equal(totalDiscount, 141);
  });

  it('stacks disjoint combos (the 9 Teas ORD-1030 cart)', () => {
    const items = [
      { menuItemId: 'coffee', price: 49, quantity: 1 },  // price-override already ₹49
      { menuItemId: 'momos', price: 99, quantity: 1 },
      { menuItemId: PIZZA.tomato, price: 110, quantity: 1 },
      { menuItemId: PIZZA.corn, price: 110, quantity: 1 },
      { menuItemId: PIZZA.caps, price: 110, quantity: 1 },
      { menuItemId: PIZZA.onion, price: 110, quantity: 1 },
      { menuItemId: 'burger', price: 70, quantity: 1 },
      { menuItemId: 'fries', price: 90, quantity: 1 },
      { menuItemId: 'coke', price: 35, quantity: 1 },
    ];
    const { appliedCombos, totalDiscount } = resolveAutoCombos(
      [coffeeMomos, fourPizza, burgerCombo], items);
    const byId = Object.fromEntries(appliedCombos.map((c) => [c.offerId, c]));
    assert.equal(byId.combo4pizza.discountAmount, 141);       // 440 - 299
    assert.equal(byId.comboBFC.discountAmount, 46);           // 195 - 149
    assert.equal(byId.comboCM, undefined);                    // 148 - 149 < 0 → skipped
    assert.equal(totalDiscount, 187);
  });

  it('skips non-beneficial combos (saving <= 0)', () => {
    const items = [
      { menuItemId: 'coffee', price: 49, quantity: 1 },
      { menuItemId: 'momos', price: 99, quantity: 1 },
    ];
    const { appliedCombos, totalDiscount } = resolveAutoCombos([coffeeMomos], items);
    assert.equal(appliedCombos.length, 0);
    assert.equal(totalDiscount, 0);
  });

  it('applies multiple sets of the same combo', () => {
    const items = [
      { menuItemId: 'burger', price: 70, quantity: 2 },
      { menuItemId: 'fries', price: 90, quantity: 2 },
      { menuItemId: 'coke', price: 35, quantity: 2 },
    ];
    const { appliedCombos, totalDiscount } = resolveAutoCombos([burgerCombo], items);
    assert.equal(appliedCombos[0].sets, 2);
    assert.equal(appliedCombos[0].discountAmount, 92); // 46 × 2
    assert.equal(totalDiscount, 92);
  });

  it('aggregates split cart lines for the same item', () => {
    const items = [
      { menuItemId: 'burger', price: 70, quantity: 1 },
      { menuItemId: 'burger', price: 70, quantity: 1 },
      { menuItemId: 'fries', price: 90, quantity: 2 },
      { menuItemId: 'coke', price: 35, quantity: 2 },
    ];
    const { appliedCombos } = resolveAutoCombos([burgerCombo], items);
    assert.equal(appliedCombos[0].sets, 2);
  });

  it('returns empty for empty inputs', () => {
    assert.deepEqual(resolveAutoCombos([], []), { appliedCombos: [], totalDiscount: 0 });
    assert.deepEqual(resolveAutoCombos(null, null), { appliedCombos: [], totalDiscount: 0 });
  });
});
