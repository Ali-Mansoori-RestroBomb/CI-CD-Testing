/**
 * Model schema test: verifies that Recipe + Preparation schemas accept variantQuantities
 * on ingredient lines without a live DB connection (in-memory doc construction only).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('Recipe schema accepts variantQuantities on ingredient lines', async () => {
  const { default: Recipe } = await import('../models/Recipe.js');

  const vq = [{ variantKey: '4pc', quantity: 4 }, { variantKey: '6pc', quantity: 6 }];
  const id = new (await import('mongoose')).default.Types.ObjectId();
  const menuId = new (await import('mongoose')).default.Types.ObjectId();

  const doc = new Recipe({
    restaurantId: id,
    menuItemId: menuId,
    ingredients: [{ ingredientId: id, quantity: 6, unit: 'piece', variantQuantities: vq }],
    yield: 1,
  });

  const obj = doc.toObject();
  assert.deepEqual(obj.ingredients[0].variantQuantities, vq);
});

test('Preparation schema accepts variantQuantities on ingredient lines', async () => {
  const { default: Preparation } = await import('../models/Preparation.js');

  const vq = [{ variantLabel: 'Large', quantity: 3 }];
  const id = new (await import('mongoose')).default.Types.ObjectId();

  const doc = new Preparation({
    restaurantId: id,
    name: 'Test Sauce',
    ingredients: [{ ingredientId: id, quantity: 2, unit: 'piece', variantQuantities: vq }],
    yield: 1,
  });

  const obj = doc.toObject();
  assert.deepEqual(obj.ingredients[0].variantQuantities, vq);
});

test('Recipe ingredient without variantQuantities resolves to undefined (back-compat)', async () => {
  const { default: Recipe } = await import('../models/Recipe.js');
  const id = new (await import('mongoose')).default.Types.ObjectId();
  const menuId = new (await import('mongoose')).default.Types.ObjectId();

  const doc = new Recipe({
    restaurantId: id,
    menuItemId: menuId,
    ingredients: [{ ingredientId: id, quantity: 5, unit: 'kg' }],
    yield: 1,
  });

  const obj = doc.toObject();
  // default: undefined means the field should not be set
  assert.equal(obj.ingredients[0].variantQuantities, undefined);
});
