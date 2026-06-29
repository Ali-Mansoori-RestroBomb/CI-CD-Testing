import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeRecipeCost } from './recipeCost.js';

test('computeRecipeCost sums qty×cost / yield', () => {
  const lines = [{ ingredientId: 'a', quantity: 2 }, { ingredientId: 'b', quantity: 0.5 }];
  const cost = { a: 10, b: 40 }; // ₹/unit
  assert.equal(computeRecipeCost(lines, cost, 1), 2*10 + 0.5*40); // 40
  assert.equal(computeRecipeCost(lines, cost, 2), (2*10 + 0.5*40)/2); // 20
});

test('missing cost → line contributes 0; empty yield → 1', () => {
  assert.equal(computeRecipeCost([{ ingredientId: 'x', quantity: 3 }], {}, 0), 0);
});

test('uses resolveQty override when provided', () => {
  const cost = { a: 400 };
  const c = computeRecipeCost([{ ingredientId: 'a', quantity: 22, unit: 'g' }], cost, 1, { resolveQty: () => 0.022 });
  assert.equal(c, 0.022 * 400); // 8.8
});

test('empty lines array returns 0', () => {
  assert.equal(computeRecipeCost([], { a: 10 }, 1), 0);
});

test('ingredientId as object with toString (Mongo ObjectId shape)', () => {
  const id = { toString: () => 'mongo-id-1' };
  assert.equal(computeRecipeCost([{ ingredientId: id, quantity: 5 }], { 'mongo-id-1': 3 }, 1), 15);
});
