import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePack, unitFamily, toIngredientUnit, hasMultiplier } from './packParse.js';

test('pack text → stock in one billed unit', () => {
  const cases = [
    ['Amul Taaza Toned Milk 1L x 12', { qty: 12, unit: 'litre' }],
    ['Amul Taaza 1 L × 12', { qty: 12, unit: 'litre' }],
    ['12 x 1L Milk', { qty: 12, unit: 'litre' }],
    ['Onion 5 kg', { qty: 5, unit: 'kg' }],
    ['Onion 5kg Bag', { qty: 5, unit: 'kg' }],
    ['Paneer 200g (Pack of 2)', { qty: 0.4, unit: 'kg' }],
    ['Coca Cola 750ml x 24', { qty: 18, unit: 'litre' }],
    ['Amul Butter 500 g', { qty: 0.5, unit: 'kg' }],
    ['Eggs 30 pcs', { qty: 30, unit: 'piece' }],
    ['Sunflower Oil 1.5 Ltr', { qty: 1.5, unit: 'litre' }],
    ['Fortune Oil 15 Litres Tin', { qty: 15, unit: 'litre' }],
  ];
  for (const [text, want] of cases) assert.deepEqual(parsePack(text), want, text);
});

test('no pack, or words that only look like units, give null', () => {
  for (const text of ['Tomato', 'Gold Coin Atta', 'Item 2 Gold', 'Delivery charges', '', null, 'Rs 10 off']) {
    assert.equal(parsePack(text), null, String(text));
  }
});

test('unit families and conversion into the ingredient unit', () => {
  assert.deepEqual(unitFamily('KGS'), { base: 'kg', factor: 1 });
  assert.deepEqual(unitFamily('gm'), { base: 'kg', factor: 0.001 });
  assert.deepEqual(unitFamily('ML'), { base: 'litre', factor: 0.001 });
  assert.deepEqual(unitFamily('Nos'), { base: 'piece', factor: 1 });
  assert.equal(unitFamily('crate'), null);
  assert.equal(toIngredientUnit(0.4, 'kg', 'g'), 400);
  assert.equal(toIngredientUnit(12, 'litre', 'litre'), 12);
  assert.equal(toIngredientUnit(18, 'litre', 'ml'), 18000);
  assert.equal(toIngredientUnit(5, 'kg', 'litre'), null);
});

test('explicit multipliers are recognised; a bare count is not one', () => {
  for (const t of ['Coke 750ml x 24', '12 x 1L', 'Paneer 200g (Pack of 2)', 'Eggs 6 × 5']) assert.equal(hasMultiplier(t), true, t);
  for (const t of ['Eggs 30 pcs', 'Onion 5 kg', 'Tomato']) assert.equal(hasMultiplier(t), false, t);
});

test('ambiguous multipliers give null, never a guess', () => {
  assert.equal(parsePack('Maggi 70g x 12 x 4'), null);
  assert.equal(parsePack('Milk 500 ml x 20 (Pack of 2)'), null);
  assert.deepEqual(parsePack('Milk 1L x 12'), { qty: 12, unit: 'litre' });
  assert.notDeepEqual(parsePack('Milk 1L x 12 l'), { qty: 1, unit: 'litre' });
});
