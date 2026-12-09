import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveLineQuantity } from './resolveLineQuantity.js';

test('resolveLineQuantity: key match returns variant quantity', () => {
  const line = {
    ingredientId: 'a',
    quantity: 6,
    unit: 'piece',
    variantQuantities: [{ variantKey: '4pc', quantity: 4 }, { variantKey: '6pc', quantity: 6 }],
  };
  assert.equal(resolveLineQuantity(line, { variantKey: '4pc' }), 4);
  assert.equal(resolveLineQuantity(line, { variantKey: '6pc' }), 6);
});

test('resolveLineQuantity: no key match falls back to base quantity', () => {
  const line = {
    ingredientId: 'a',
    quantity: 6,
    unit: 'piece',
    variantQuantities: [{ variantKey: '4pc', quantity: 4 }, { variantKey: '6pc', quantity: 6 }],
  };
  assert.equal(resolveLineQuantity(line, { variantKey: '8pc' }), 6); // no match → base
  assert.equal(resolveLineQuantity(line, {}), 6);                    // no variant → base
});

test('resolveLineQuantity: label fallback, case-insensitive', () => {
  const l2 = { quantity: 2, variantQuantities: [{ variantLabel: 'Large', quantity: 3 }] };
  assert.equal(resolveLineQuantity(l2, { variantLabel: 'large' }), 3);
});

test('resolveLineQuantity: no variantQuantities → base quantity', () => {
  assert.equal(resolveLineQuantity({ quantity: 5 }, { variantKey: 'x' }), 5);
});

test('resolveLineQuantity: empty variantQuantities array → base quantity', () => {
  assert.equal(resolveLineQuantity({ quantity: 7, variantQuantities: [] }, { variantKey: 'x' }), 7);
});

test('resolveLineQuantity: null line → 0', () => {
  assert.equal(resolveLineQuantity(null, {}), 0);
});

test('resolveLineQuantity: empty-string variantKey falls through to label match', () => {
  const line = {
    quantity: 5,
    variantQuantities: [{ variantLabel: 'Large', quantity: 3 }],
  };
  // variantKey='' must NOT be treated as an exact key match (which would fail and skip label)
  assert.equal(resolveLineQuantity(line, { variantKey: '', variantLabel: 'Large' }), 3);
});
