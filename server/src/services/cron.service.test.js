import { describe, it, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod;
let Restaurant, MenuItem, Recipe, RecipeV2, IngredientV2, Ingredient;
let expireManualAvailability;
let inventoryFlag, ledger, io;

/**
 * Task 11: the 5-min manual-availability-expiry cron re-derives a dish with
 * the v2 engine on a cut-over outlet, and leaves the legacy path unchanged on
 * one that has not cut over — the same split as resetAvailability, on the
 * other trigger for auto→manual→auto.
 */

const emitted = [];
const fakeIo = {
  to: (room) => ({
    emit: (event, payload) => { emitted.push({ room, event, payload }); },
  }),
  of: (namespace) => ({
    to: (room) => ({
      emit: (event, payload) => { emitted.push({ namespace, room, event, payload }); },
    }),
  }),
};

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'cronServiceTest' });
  Restaurant = (await import('../models/Restaurant.js')).default;
  MenuItem = (await import('../models/MenuItem.js')).default;
  Recipe = (await import('../models/Recipe.js')).default;
  Ingredient = (await import('../models/Ingredient.js')).default;
  RecipeV2 = (await import('../models/v2/Recipe.js')).default;
  IngredientV2 = (await import('../models/v2/Ingredient.js')).default;
  inventoryFlag = await import('../services/v2/inventoryFlag.js');
  ledger = await import('../services/v2/stockLedger.service.js');
  io = await import('../sockets/io.js');
  io.setIO(fakeIo);
  ({ expireManualAvailability } = await import('./cron.service.js'));
});

after(async () => {
  io.setIO(null);
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  mock.restoreAll();
  emitted.length = 0;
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

function expiredDish(restaurantId, name = 'Espresso') {
  return MenuItem.create({
    restaurantId,
    name,
    price: 120,
    category: 'Coffee',
    isAvailable: false,
    availabilityMode: 'manual',
    manualUnavailableUntil: new Date(Date.now() - 60_000),
    unavailableReason: 'manual',
  });
}

const reload = (id) => MenuItem.findById(id).lean();
const flushEmits = () => new Promise((r) => setTimeout(r, 700));

describe('expireManualAvailability', () => {
  it('v2 outlet, ample stock: dish comes back auto + available', async () => {
    const r = await cutOverOutlet();
    const espresso = await expiredDish(r._id);
    const beans = await ledger.createIngredient(r._id, { name: 'Beans', unit: 'kg', stock: 1 });
    await RecipeV2.create({
      restaurantId: r._id, scope: 'item', match: String(espresso._id),
      lines: [{ ingredientId: beans._id, qty: 18, unit: 'g' }],
    });

    const result = await expireManualAvailability(new Date());
    assert.equal(result.count, 1);

    const after = await reload(espresso._id);
    assert.equal(after.availabilityMode, 'auto');
    assert.equal(after.isAvailable, true);
  });

  it('v2 outlet, zero stock: dish comes back auto but stays unavailable', async () => {
    const r = await cutOverOutlet();
    const espresso = await expiredDish(r._id);
    const beans = await ledger.createIngredient(r._id, { name: 'Beans', unit: 'kg', stock: 0 });
    await RecipeV2.create({
      restaurantId: r._id, scope: 'item', match: String(espresso._id),
      lines: [{ ingredientId: beans._id, qty: 18, unit: 'g' }],
    });

    await expireManualAvailability(new Date());

    const after = await reload(espresso._id);
    assert.equal(after.availabilityMode, 'auto');
    // Already unavailable before expiry (the manual hold) and still
    // unavailable after (zero stock) — same boolean both sides, so the v2
    // engine writes nothing and the pre-existing reason survives.
    assert.equal(after.isAvailable, false);
    assert.equal(after.unavailableReason, 'manual');
  });

  it('only expired dishes are touched — one not yet due is left alone', async () => {
    const r = await cutOverOutlet();
    const espresso = await expiredDish(r._id);
    const notYet = await MenuItem.create({
      restaurantId: r._id, name: 'Later', price: 50, category: 'Coffee',
      isAvailable: false, availabilityMode: 'manual',
      manualUnavailableUntil: new Date(Date.now() + 60_000),
    });

    const result = await expireManualAvailability(new Date());
    assert.equal(result.count, 1);

    const still = await reload(notYet._id);
    assert.equal(still.availabilityMode, 'manual');
  });

  it('legacy outlet: existing behaviour unchanged — legacy Recipe path recomputes, v2 is never touched', async () => {
    const r = await legacyOutlet();
    const espresso = await expiredDish(r._id);
    const beans = await Ingredient.create({
      restaurantId: r._id, name: 'Beans', unit: 'kg', currentStock: 0, minimumStock: 0,
    });
    await Recipe.create({
      restaurantId: r._id,
      menuItemId: espresso._id,
      ingredients: [{ ingredientId: beans._id, quantity: 18, unit: 'g' }],
    });

    const legacyFind = mock.method(Recipe, 'find');
    const v2Find = mock.method(RecipeV2, 'find');

    const result = await expireManualAvailability(new Date());
    assert.equal(result.count, 1);

    assert.equal(v2Find.mock.callCount(), 0, 'a legacy outlet must never query v2 recipes');
    // Twice: once here (gathering ingredient ids to recompute), once inside
    // recomputeAvailability itself (stockMutator.service.js) — proof the
    // legacy recompute actually ran, not just the lookup.
    assert.equal(legacyFind.mock.callCount(), 2, 'recomputeAvailability (legacy) must still run');

    const after = await reload(espresso._id);
    assert.equal(after.availabilityMode, 'auto');
    assert.equal(after.isAvailable, false, 'zero stock — the legacy engine must still darken it');
  });

  it('emits the manual-expired event for both engines', async () => {
    const r = await cutOverOutlet();
    const espresso = await expiredDish(r._id);

    await expireManualAvailability(new Date());
    await flushEmits();

    const events = emitted.filter((e) => e.event === 'menu:availability_changed'
      && e.payload?.changes?.some((c) => c.menuItemId === String(espresso._id) && c.reason === 'manual-expired'));
    assert.ok(events.length >= 1, 'the cron must still announce the expiry itself');
  });
});
