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

// Task-3 extension: g-unit line on a kg-based ingredient costs by 0.001× via resolveQty hook
test('resolveQty with toBaseQuantity: g line on kg ingredient costs 0.001×', async () => {
  // Importing here to keep the test self-contained
  const { toBaseQuantity } = await import('./unitConvert.js');
  const { resolveLineQuantity } = await import('./resolveLineQuantity.js');

  const cost = { a: 400 }; // ₹ per kg
  const line = { ingredientId: 'a', quantity: 22, unit: 'g', _ingredientUnit: 'kg' };
  const resolveQty = (l) => toBaseQuantity(resolveLineQuantity(l, {}), l.unit, l._ingredientUnit);

  // 22g → 0.022 kg → 0.022 × 400 = 8.8
  const c = computeRecipeCost([line], cost, 1, { resolveQty });
  assert.ok(Math.abs(c - 8.8) < 1e-9, `expected 8.8 got ${c}`);
});
