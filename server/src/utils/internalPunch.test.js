import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Recipe, computeInternalValues;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Recipe } = await import('../models/Recipe.js'));
  await import('../models/MenuItem.js'); await import('../models/Ingredient.js');
  ({ computeInternalValues } = await import('./internalPunch.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await Recipe.deleteMany({}); });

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
});
