import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Restaurant, LegacyIngredient, IngredientV2;
let getPurchaseSuggestions, applyStockChange, verifyLedgerInvariant, __clearFlagCache;

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Restaurant } = await import('../models/Restaurant.js'));
  ({ default: LegacyIngredient } = await import('../models/Ingredient.js'));
  await import('../models/Order.js');
  await import('../models/Recipe.js');
  await import('../models/MenuItem.js');
  ({ default: IngredientV2 } = await import('../models/v2/Ingredient.js'));
  ({ getPurchaseSuggestions } = await import('./analytics.controller.js'));
  ({ applyStockChange, verifyLedgerInvariant } = await import('../services/v2/stockLedger.service.js'));
  ({ __clearFlagCache } = await import('../services/v2/inventoryFlag.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => {
  for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({});
  __clearFlagCache();
});

function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

function ownerFixture() {
  return {
    name: 'Owner', email: `owner-${Date.now()}-${Math.random()}@example.com`,
    phone: '9999999999', passwordHash: 'x',
  };
}

async function v2Restaurant() {
  return Restaurant.create({ name: 'Outlet', owner: ownerFixture(), flags: { inventoryV2: true } });
}

async function legacyRestaurant() {
  return Restaurant.create({ name: 'Legacy Outlet', owner: ownerFixture() });
}

describe('getPurchaseSuggestions (R7)', () => {
  it('(R7) a v2 outlet gets suggestions from the v2 reorder engine in the legacy row shape', async () => {
    const restaurant = await v2Restaurant();
    const rid = restaurant._id;
    const ridStr = String(rid);
    const milk = await IngredientV2.create({ restaurantId: rid, name: 'Milk', unit: 'litre', cost: 60, par: 20 });
    await applyStockChange(rid, [{ ingredientId: milk._id, delta: 4 }], { type: 'purchase', referenceType: 'manual' });
    assert.equal((await verifyLedgerInvariant(rid)).ok, true);

    const res = mockRes();
    await getPurchaseSuggestions(
      { params: { restaurantId: ridStr }, user: { restaurantId: ridStr, role: 'owner' } },
      res,
      (e) => { throw e; },
    );

    const row = res.body.find((r) => r.name === 'Milk');
    assert.ok(row, `expected a Milk row: ${JSON.stringify(res.body)}`);
    assert.equal(row.currentStock, 4);
    assert.equal(row.minimumStock, 20);
    assert.ok(row.suggestedOrderQty > 0);
    assert.equal(row.estimatedCost, Math.round(row.suggestedOrderQty * 60 * 100) / 100);
  });

  it('(R7b) a legacy outlet still gets the legacy computation', async () => {
    const restaurant = await legacyRestaurant();
    const rid = restaurant._id;
    const ridStr = String(rid);
    await LegacyIngredient.create({
      restaurantId: rid, name: 'Sugar', unit: 'kg', minimumStock: 10, currentStock: 2, costPerUnit: 5, isActive: true,
    });

    const res = mockRes();
    await getPurchaseSuggestions(
      { params: { restaurantId: ridStr }, user: { restaurantId: ridStr, role: 'owner' } },
      res,
      (e) => { throw e; },
    );

    const row = res.body.find((r) => r.name === 'Sugar');
    assert.ok(row, `expected a Sugar row: ${JSON.stringify(res.body)}`);
    assert.equal(row.currentStock, 2);
    assert.equal(row.minimumStock, 10);
    assert.equal(row.costPerUnit, 5);
  });
});
