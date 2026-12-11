import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, LegacyRecipe, IngredientV2, RecipeV2, dishCostMap, __clearFlagCache;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'dishCostMapTest' });
  Restaurant = (await import('../models/Restaurant.js')).default;
  LegacyRecipe = (await import('../models/Recipe.js')).default;
  IngredientV2 = (await import('../models/v2/Ingredient.js')).default;
  RecipeV2 = (await import('../models/v2/Recipe.js')).default;
  ({ dishCostMap } = await import('./dishCostMap.js'));
  ({ __clearFlagCache } = await import('./v2/inventoryFlag.js'));
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Restaurant.deleteMany({});
  await LegacyRecipe.deleteMany({});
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

describe('dishCostMap', () => {
  it('(a) with flags.inventoryV2 false returns calculatedCost from the legacy Recipe', async () => {
    const restaurant = await Restaurant.create({ name: 'Outlet', owner: ownerFixture(), flags: { inventoryV2: false } });
    const menuItemId = new mongoose.Types.ObjectId();
    await LegacyRecipe.create({ restaurantId: restaurant._id, menuItemId, ingredients: [], calculatedCost: 42 });

    const map = await dishCostMap(restaurant._id);
    assert.deepEqual(map, { [String(menuItemId)]: 42 });
  });

  it('(b) with flags.inventoryV2 true returns the v2 cost and ignores a legacy Recipe for the same dish', async () => {
    const restaurant = await Restaurant.create({ name: 'Outlet', owner: ownerFixture(), flags: { inventoryV2: true } });
    const menuItemId = new mongoose.Types.ObjectId();
    await LegacyRecipe.create({ restaurantId: restaurant._id, menuItemId, ingredients: [], calculatedCost: 999 });

    const onion = await IngredientV2.create({ restaurantId: restaurant._id, name: 'Onion', unit: 'kg', cost: 34, yieldPercent: 85 });
    await RecipeV2.create({
      restaurantId: restaurant._id,
      scope: 'item',
      match: String(menuItemId),
      lines: [{ ingredientId: onion._id, qty: 200, unit: 'g' }],
    });

    const map = await dishCostMap(restaurant._id);
    // 0.2kg × (34×100÷85 = 40/kg usable) = 8, not the legacy 999.
    assert.deepEqual(map, { [String(menuItemId)]: 8 });
  });
});
