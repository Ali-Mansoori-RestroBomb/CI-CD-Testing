import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Recipe, Restaurant, IngredientV2, RecipeV2, computeInternalValues, __clearFlagCache;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Recipe } = await import('../models/Recipe.js'));
  await import('../models/MenuItem.js'); await import('../models/Ingredient.js');
  ({ default: Restaurant } = await import('../models/Restaurant.js'));
  ({ default: IngredientV2 } = await import('../models/v2/Ingredient.js'));
  ({ default: RecipeV2 } = await import('../models/v2/Recipe.js'));
  ({ computeInternalValues } = await import('./internalPunch.js'));
  ({ __clearFlagCache } = await import('../services/v2/inventoryFlag.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => {
  await Recipe.deleteMany({});
  await Restaurant.deleteMany({});
  await IngredientV2.deleteMany({});
  await RecipeV2.deleteMany({});
  __clearFlagCache();
});

function ownerFixture() {
  return {
    name: 'Owner', email: `owner-${Date.now()}-${Math.random()}@example.com`,
    phone: '9999999999', passwordHash: 'x',
  };
}

describe('computeInternalValues', () => {
  it('sums menu price and recipe cost', async () => {
    const rid = new mongoose.Types.ObjectId();
    const m1 = new mongoose.Types.ObjectId();
    await Recipe.create({ restaurantId: rid, menuItemId: m1, calculatedCost: 40, ingredients: [] });
    const items = [
      { menuItemId: m1, price: 90, quantity: 2 },   // menu 180, cost 80
      { menuItemId: new mongoose.Types.ObjectId(), price: 50, quantity: 1 }, // no recipe → cost 0
    ];
    const r = await computeInternalValues(items, rid);
    assert.equal(r.menuValue, 230);   // 180 + 50
    assert.equal(r.costValue, 80);    // 40*2 + 0
  });

  it('on a v2 outlet, costs from the v2 recipe and ignores a stale legacy Recipe', async () => {
    const restaurant = await Restaurant.create({ name: 'Outlet', owner: ownerFixture(), flags: { inventoryV2: true } });
    const rid = restaurant._id;
    const menuItemId = new mongoose.Types.ObjectId();
    // stale legacy recipe — must be ignored on a v2 outlet
    await Recipe.create({ restaurantId: rid, menuItemId, calculatedCost: 99, ingredients: [] });

    const onion = await IngredientV2.create({ restaurantId: rid, name: 'Onion', unit: 'kg', cost: 34, yieldPercent: 85 });
    const bun = await IngredientV2.create({ restaurantId: rid, name: 'Bun', unit: 'piece', cost: 8 });
    await RecipeV2.create({
      restaurantId: rid,
      scope: 'item',
      match: String(menuItemId),
      lines: [
        { ingredientId: onion._id, qty: 200, unit: 'g' },
        { ingredientId: bun._id, qty: 1, unit: 'piece' },
      ],
    });

    const items = [{ menuItemId, price: 50, quantity: 2 }];
    const r = await computeInternalValues(items, rid);
    assert.equal(r.menuValue, 100);
    assert.equal(r.costValue, 32); // 16 (v2 dish cost) × 2, not 99 × 2
  });
});
