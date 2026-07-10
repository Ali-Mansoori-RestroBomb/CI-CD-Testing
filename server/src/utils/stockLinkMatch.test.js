import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stockLinkMatch } from './stockLinkMatch.js';

const ings = [
  { _id: 'a', name: 'Wild Mushroom Dim-sum' },
  { _id: 'b', name: 'Watermelon Drink' },
  { _id: 'c', name: 'Veggie Momo' },
];

test('exact normalized match', () => {
  assert.deepEqual(stockLinkMatch('Watermelon Drink', ings), { ingredientId: 'b', confidence: 'exact' });
  assert.deepEqual(stockLinkMatch('veggie momo', ings), { ingredientId: 'c', confidence: 'exact' });
});

test('token-subset partial match (menu name shorter than ingredient)', () => {
  assert.deepEqual(stockLinkMatch('Wild Mushroom', ings), { ingredientId: 'a', confidence: 'partial' });
});

test('no match → null', () => {
  assert.equal(stockLinkMatch('Totally Unrelated', ings), null);
  assert.equal(stockLinkMatch('', ings), null);
});

test('ambiguous partial (two candidates) → null', () => {
  const two = [{ _id: 'x', name: 'Veggie Momo' }, { _id: 'y', name: 'Paneer Momo' }];
  assert.equal(stockLinkMatch('Momo', two), null);
});

test('add-on label matching (e.g. Extra Cheese → Cheese)', () => {
  const addons = [{ _id: 'c1', name: 'Cheese' }, { _id: 'k1', name: 'Ketchup' }];
  assert.deepEqual(stockLinkMatch('Extra Cheese', addons), { ingredientId: 'c1', confidence: 'partial' });
  assert.deepEqual(stockLinkMatch('Ketchup', addons), { ingredientId: 'k1', confidence: 'exact' });
});
