import { describe, it, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod;
let Restaurant, MenuItem, Recipe, RecipeV2, IngredientV2, Ingredient;
let resetAvailability;
let inventoryFlag, ledger;

/**
 * Task 11: returning a dish to auto re-derives it with the v2 engine on a
 * cut-over outlet, and leaves the legacy path untouched on one that has not
 * cut over. Behavioural throughout — real documents, real reads back — same
 * style as soldOutV2.test.js.
 */

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'menuAvailabilityControllerTest' });
  Restaurant = (await import('../models/Restaurant.js')).default;
  MenuItem = (await import('../models/MenuItem.js')).default;
  Recipe = (await import('../models/Recipe.js')).default;
  Ingredient = (await import('../models/Ingredient.js')).default;
  RecipeV2 = (await import('../models/v2/Recipe.js')).default;
  IngredientV2 = (await import('../models/v2/Ingredient.js')).default;
  inventoryFlag = await import('../services/v2/inventoryFlag.js');
  ledger = await import('../services/v2/stockLedger.service.js');
  ({ resetAvailability } = await import('./menuAvailability.controller.js'));
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  mock.restoreAll();
  inventoryFlag.__clearFlagCache();
  await Promise.all([
    Restaurant.deleteMany({}),
    MenuItem.deleteMany({}),
    Recipe.deleteMany({}),
    Ingredient.deleteMany({}),
    RecipeV2.deleteMany({}),
    IngredientV2.deleteMany({}),
  ]);
});

function ownerFixture() {
  return {
    name: 'Owner',
    email: `owner-${Date.now()}-${Math.random()}@example.com`,
    phone: '9999999999',
    passwordHash: 'x',
  };
}

async function cutOverOutlet({ autoDisable = true } = {}) {
  return Restaurant.create({
    name: 'V2 outlet',
    owner: ownerFixture(),
    flags: { inventoryV2: true },
    settings: { inventory: { autoDisableOnZeroStock: autoDisable } },
  });
}

async function legacyOutlet() {
  return Restaurant.create({
    name: 'Legacy outlet',
    owner: ownerFixture(),
    settings: { inventory: { autoDisableOnZeroStock: true } },
  });
}

function manualDish(restaurantId, name = 'Espresso') {
  return MenuItem.create({
    restaurantId,
    name,
    price: 120,
    category: 'Coffee',
    isAvailable: false,
    availabilityMode: 'manual',
    manualUnavailableUntil: null,
    unavailableReason: 'manual',
  });
}

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}

function req(restaurantId, itemId) {
  return { params: { restaurantId: String(restaurantId), itemId: String(itemId) } };
}

describe('resetAvailability', () => {
  it('v2 outlet, ample stock: dish comes back auto + available', async () => {
    const r = await cutOverOutlet();
    const espresso = await manualDish(r._id);
    const beans = await ledger.createIngredient(r._id, { name: 'Beans', unit: 'kg', stock: 1 });
    await RecipeV2.create({
      restaurantId: r._id, scope: 'item', match: String(espresso._id),
      lines: [{ ingredientId: beans._id, qty: 18, unit: 'g' }],
    });

    const res = mockRes();
    await resetAvailability(req(r._id, espresso._id), res);
    assert.ok(res.statusCode < 400, JSON.stringify(res.body));

    const after = await MenuItem.findById(espresso._id).lean();
    assert.equal(after.availabilityMode, 'auto');
    assert.equal(after.isAvailable, true);
  });

  it('v2 outlet, zero stock: dish comes back auto but stays unavailable', async () => {
    const r = await cutOverOutlet();
    const espresso = await manualDish(r._id);
    const beans = await ledger.createIngredient(r._id, { name: 'Beans', unit: 'kg', stock: 0 });
    await RecipeV2.create({
      restaurantId: r._id, scope: 'item', match: String(espresso._id),
      lines: [{ ingredientId: beans._id, qty: 18, unit: 'g' }],
    });

    await resetAvailability(req(r._id, espresso._id), mockRes());

    const after = await MenuItem.findById(espresso._id).lean();
    assert.equal(after.availabilityMode, 'auto');
    // Already unavailable before the reset (the manual hold) and still
    // unavailable after (zero stock) — same boolean both sides of the flip,
    // so the v2 engine writes nothing and the pre-existing reason survives.
    assert.equal(after.isAvailable, false);
    assert.equal(after.unavailableReason, 'manual');
  });

  it('v2 outlet, no v2 recipe: mode flips but isAvailable is left as reset sets it', async () => {
    const r = await cutOverOutlet();
    const water = await manualDish(r._id, 'Bottled water');

    await resetAvailability(req(r._id, water._id), mockRes());

    const after = await MenuItem.findById(water._id).lean();
    assert.equal(after.availabilityMode, 'auto');
    // No recipe to gate it → nothing recomputes isAvailable; it stays at
    // whatever the reset's own $set left it at (unchanged from before reset).
    assert.equal(after.isAvailable, false);
  });

  it('v2 outlet, auto-disable off: recompute is shadow-only, isAvailable unchanged', async () => {
    const r = await cutOverOutlet({ autoDisable: false });
    const espresso = await manualDish(r._id);
    const beans = await ledger.createIngredient(r._id, { name: 'Beans', unit: 'kg', stock: 1 });
    await RecipeV2.create({
      restaurantId: r._id, scope: 'item', match: String(espresso._id),
      lines: [{ ingredientId: beans._id, qty: 18, unit: 'g' }],
    });

    await resetAvailability(req(r._id, espresso._id), mockRes());

    const after = await MenuItem.findById(espresso._id).lean();
    assert.equal(after.availabilityMode, 'auto');
    assert.equal(after.isAvailable, false, 'owner never opted into auto-disable');
  });

  it('legacy outlet: existing behaviour unchanged — legacy Recipe path recomputes, v2 is never touched', async () => {
    const r = await legacyOutlet();
    const espresso = await manualDish(r._id);
    const beans = await Ingredient.create({
      restaurantId: r._id, name: 'Beans', unit: 'kg', currentStock: 1, minimumStock: 0,
    });
    await Recipe.create({
      restaurantId: r._id,
      menuItemId: espresso._id,
      ingredients: [{ ingredientId: beans._id, quantity: 18, unit: 'g' }],
    });

    const legacyFind = mock.method(Recipe, 'find');
    const v2Find = mock.method(RecipeV2, 'findOne');

    const res = mockRes();
    await resetAvailability(req(r._id, espresso._id), res);
    assert.ok(res.statusCode < 400, JSON.stringify(res.body));

    assert.equal(v2Find.mock.callCount(), 0, 'a legacy outlet must never query the v2 recipe');
    assert.equal(legacyFind.mock.callCount(), 1, 'recomputeAvailability (legacy) must still run');

    const after = await MenuItem.findById(espresso._id).lean();
    assert.equal(after.availabilityMode, 'auto');
    assert.equal(after.isAvailable, true);
  });
});
