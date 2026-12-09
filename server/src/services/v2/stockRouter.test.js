import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, IngredientV2, RecipeV2, MenuItem, Ingredient, ledger, mod;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'stockRouterTest' });
  Restaurant = (await import('../../models/Restaurant.js')).default;
  IngredientV2 = (await import('../../models/v2/Ingredient.js')).default;
  RecipeV2 = (await import('../../models/v2/Recipe.js')).default;
  MenuItem = (await import('../../models/MenuItem.js')).default;
  Ingredient = (await import('../../models/Ingredient.js')).default;
  ledger = await import('./stockLedger.service.js');
  mod = await import('./stockRouter.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([
    Restaurant.deleteMany({}), IngredientV2.deleteMany({}), RecipeV2.deleteMany({}),
    MenuItem.deleteMany({}), Ingredient.deleteMany({}),
  ]);
  mod.__clearFlagCache();
});

function ownerFixture() {
  return {
    name: 'Owner', email: `owner-${Date.now()}-${Math.random()}@example.com`,
    phone: '9999999999', passwordHash: 'x',
  };
}

async function outlet(v2) {
  return Restaurant.create({ name: 'Outlet', owner: ownerFixture(), flags: { inventoryV2: v2 } });
}

describe('routeOrderDeduction', () => {
  it('(a) an outlet with the flag off uses the legacy engine and leaves v2 untouched', async () => {
    const r = await outlet(false);
    const v2ing = await ledger.createIngredient(r._id, { name: 'Batter', unit: 'kg', stock: 5 });
    const mi = await MenuItem.create({ restaurantId: r._id, name: 'Dosa', price: 90, category: 'Mains' });
    await RecipeV2.create({
      restaurantId: r._id, scope: 'item', match: String(mi._id),
      lines: [{ ingredientId: v2ing._id, qty: 100, unit: 'g' }],
    });

    const res = await mod.routeOrderDeduction(
      { _id: new mongoose.Types.ObjectId(), orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 1 }] },
      r._id, {},
    );
    assert.equal(res.engine, 'legacy');
    const fresh = await IngredientV2.findById(v2ing._id).lean();
    assert.equal(fresh.stock, 5, 'v2 stock must not move for a legacy outlet');
  });

  it('(b) an outlet with the flag on uses the v2 engine', async () => {
    const r = await outlet(true);
    const v2ing = await ledger.createIngredient(r._id, { name: 'Batter', unit: 'kg', stock: 5 });
    const mi = await MenuItem.create({ restaurantId: r._id, name: 'Dosa', price: 90, category: 'Mains' });
    await RecipeV2.create({
      restaurantId: r._id, scope: 'item', match: String(mi._id),
      lines: [{ ingredientId: v2ing._id, qty: 100, unit: 'g' }],
    });

    const res = await mod.routeOrderDeduction(
      { _id: new mongoose.Types.ObjectId(), orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 2 }] },
      r._id, {},
    );
    assert.equal(res.engine, 'v2');
    const fresh = await IngredientV2.findById(v2ing._id).lean();
    assert.equal(fresh.stock, 4.8);
  });

  it('(c) an unknown restaurant falls back to legacy rather than throwing', async () => {
    const res = await mod.routeOrderDeduction(
      { _id: new mongoose.Types.ObjectId(), orderType: 'dine_in', items: [] },
      new mongoose.Types.ObjectId(), {},
    );
    assert.equal(res.engine, 'legacy');
  });

  it('(d) the flag lookup is cached, so a punch does not re-query per call', async () => {
    const r = await outlet(true);
    assert.equal(await mod.isInventoryV2(r._id), true);
    // Flip it behind the cache — the cached answer must persist.
    await Restaurant.updateOne({ _id: r._id }, { $set: { 'flags.inventoryV2': false } });
    assert.equal(await mod.isInventoryV2(r._id), true, 'still cached');
    mod.__clearFlagCache();
    assert.equal(await mod.isInventoryV2(r._id), false, 'fresh after clear');
  });
});

describe('routeOrderRestore', () => {
  it('(e) restore routes by the same flag', async () => {
    const r = await outlet(true);
    const v2ing = await ledger.createIngredient(r._id, { name: 'Batter', unit: 'kg', stock: 5 });
    const mi = await MenuItem.create({ restaurantId: r._id, name: 'Dosa', price: 90, category: 'Mains' });
    await RecipeV2.create({
      restaurantId: r._id, scope: 'item', match: String(mi._id),
      lines: [{ ingredientId: v2ing._id, qty: 100, unit: 'g' }],
    });
    const order = { _id: new mongoose.Types.ObjectId(), orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 2 }] };

    await mod.routeOrderDeduction(order, r._id, {});
    const res = await mod.routeOrderRestore(order, r._id, {});
    assert.equal(res.engine, 'v2');
    const fresh = await IngredientV2.findById(v2ing._id).lean();
    assert.equal(fresh.stock, 5);
  });
});
