import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Restaurant, Ingredient, IngredientV2, lowStockLines, __clearFlagCache;

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Restaurant } = await import('../models/Restaurant.js'));
  ({ default: Ingredient } = await import('../models/Ingredient.js'));
  ({ default: IngredientV2 } = await import('../models/v2/Ingredient.js'));
  ({ lowStockLines } = await import('./digest.service.js'));
  ({ __clearFlagCache } = await import('./v2/inventoryFlag.js'));
});
after(async () => {
  await mongoose.disconnect();
  await mem.stop();
});
beforeEach(async () => {
  for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({});
  __clearFlagCache();
});

describe('digest.service lowStockLines — v2 cutover (slice 8a task 13)', () => {
  it('v2 outlet: reads ingredients_v2, ignores stale legacy rows', async () => {
    const rid = new mongoose.Types.ObjectId();
    await mongoose.connection.collection('restaurants').insertOne({
      _id: rid,
      name: 'V2 Cafe',
      settings: { timezone: 'Asia/Kolkata' },
      plan: { tier: 'growth', isActive: true },
      flags: { inventoryV2: true },
    });

    // stale legacy ingredient at 0 — must NOT appear, this outlet is on v2
    await Ingredient.create({
      restaurantId: rid,
      name: 'Legacy Ghost Ingredient',
      unit: 'kg',
      currentStock: 0,
      minimumStock: 5,
      isActive: true,
    });

    await IngredientV2.create({
      restaurantId: rid,
      name: 'Out Of Stock Paneer',
      unit: 'kg',
      stock: 0,
      par: 5,
      isActive: true,
    });
    await IngredientV2.create({
      restaurantId: rid,
      name: 'Near Low Tomato',
      unit: 'kg',
      stock: 2,
      par: 5,
      isActive: true,
    });
    // not near-low: stock above par
    await IngredientV2.create({
      restaurantId: rid,
      name: 'Well Stocked Onion',
      unit: 'kg',
      stock: 10,
      par: 5,
      isActive: true,
    });
    // inactive — must be excluded
    await IngredientV2.create({
      restaurantId: rid,
      name: 'Retired Ingredient',
      unit: 'kg',
      stock: 0,
      par: 5,
      isActive: false,
    });

    const { lowStockItems, nearLowStock } = await lowStockLines(String(rid));

    assert.deepEqual(lowStockItems, ['Out Of Stock Paneer']);
    assert.deepEqual(nearLowStock, ['Near Low Tomato']);
  });

  it('legacy outlet: reads Ingredient collection, unchanged', async () => {
    const rid = new mongoose.Types.ObjectId();
    await mongoose.connection.collection('restaurants').insertOne({
      _id: rid,
      name: 'Legacy Cafe',
      settings: { timezone: 'Asia/Kolkata' },
      plan: { tier: 'growth', isActive: true },
      // no flags.inventoryV2 — legacy outlet
    });

    await Ingredient.create({
      restaurantId: rid,
      name: 'Legacy Out Of Stock',
      unit: 'kg',
      currentStock: 0,
      minimumStock: 5,
      isActive: true,
    });
    await Ingredient.create({
      restaurantId: rid,
      name: 'Legacy Near Low',
      unit: 'kg',
      currentStock: 2,
      minimumStock: 5,
      isActive: true,
    });

    // a v2 row with the same restaurantId must be ignored on a legacy outlet
    await IngredientV2.create({
      restaurantId: rid,
      name: 'V2 Ghost Ingredient',
      unit: 'kg',
      stock: 0,
      par: 5,
      isActive: true,
    });

    const { lowStockItems, nearLowStock } = await lowStockLines(String(rid));

    assert.deepEqual(lowStockItems, ['Legacy Out Of Stock']);
    assert.deepEqual(nearLowStock, ['Legacy Near Low']);
  });
});
