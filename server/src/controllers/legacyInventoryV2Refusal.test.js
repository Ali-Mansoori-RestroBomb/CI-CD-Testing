/**
 * Slice 8a Task 8 (S9) — every legacy inventory write endpoint refuses a v2
 * outlet with 409.
 *
 * The 8 handlers that already refused (receivePurchaseOrder, quickPurchase,
 * createWasteLog, stockTake, produce, patchDailyStock, submitDailyStock,
 * reopenDailyStock) are covered by src/controllers/v2/legacyRefusal.test.js
 * and are not repeated here. This file covers every remaining mutating
 * handler in inventory.controller.js and packagingRule.controller.js that
 * writes something a v2 outlet's screens never read (Ingredient CRUD, par
 * acceptance, recipes, preparations, purchase-order create/status, the
 * base-menu-item and add-on stock-link config, and packaging rules).
 * Supplier and ingredient-category handlers carry over unchanged (spec §7)
 * and are deliberately excluded.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, Ingredient, PackagingRule, __clearFlagCache;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'legacyInventoryV2RefusalTest' });
  ({ default: Restaurant } = await import('../models/Restaurant.js'));
  ({ default: Ingredient } = await import('../models/Ingredient.js'));
  ({ default: PackagingRule } = await import('../models/PackagingRule.js'));
  ({ __clearFlagCache } = await import('../services/v2/inventoryFlag.js'));
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({});
  __clearFlagCache();
});

function mockRes() {
  return {
    body: null,
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

function ownerFixture() {
  return {
    name: 'Owner',
    email: `owner-${Date.now()}-${Math.random()}@example.com`,
    phone: '9999999999',
    passwordHash: 'x',
  };
}

async function v2Restaurant() {
  return Restaurant.create({ name: 'V2 Outlet', owner: ownerFixture(), flags: { inventoryV2: true } });
}

async function legacyRestaurant() {
  return Restaurant.create({ name: 'Legacy Outlet', owner: ownerFixture() });
}

/**
 * [label, handlerName, controllerModule, extraParams]
 *
 * extraParams supplies each route's real :param names (from
 * src/routes/inventory.routes.js) as fresh fake ObjectIds — the guard sits
 * before any lookup, so a nonexistent id never changes the assertion.
 */
const HANDLERS = [
  ['createIngredient', 'createIngredient', '../controllers/inventory.controller.js', {}],
  ['updateIngredient', 'updateIngredient', '../controllers/inventory.controller.js', { ingredientId: () => new mongoose.Types.ObjectId() }],
  ['deleteIngredient', 'deleteIngredient', '../controllers/inventory.controller.js', { ingredientId: () => new mongoose.Types.ObjectId() }],
  ['acceptSuggestedPar', 'acceptSuggestedPar', '../controllers/inventory.controller.js', { ingredientId: () => new mongoose.Types.ObjectId() }],
  ['acceptAllSuggestedPars', 'acceptAllSuggestedPars', '../controllers/inventory.controller.js', {}],
  ['upsertRecipe', 'upsertRecipe', '../controllers/inventory.controller.js', {}],
  ['updateRecipe', 'updateRecipe', '../controllers/inventory.controller.js', { recipeId: () => new mongoose.Types.ObjectId() }],
  ['deleteRecipe', 'deleteRecipe', '../controllers/inventory.controller.js', { recipeId: () => new mongoose.Types.ObjectId() }],
  ['createPreparation', 'createPreparation', '../controllers/inventory.controller.js', {}],
  ['updatePreparation', 'updatePreparation', '../controllers/inventory.controller.js', { preparationId: () => new mongoose.Types.ObjectId() }],
  ['deletePreparation', 'deletePreparation', '../controllers/inventory.controller.js', { preparationId: () => new mongoose.Types.ObjectId() }],
  ['createPurchaseOrder', 'createPurchaseOrder', '../controllers/inventory.controller.js', {}],
  ['updatePOStatus', 'updatePOStatus', '../controllers/inventory.controller.js', { poId: () => new mongoose.Types.ObjectId() }],
  ['saveStockLinks', 'saveStockLinks', '../controllers/inventory.controller.js', {}],
  ['removeStockLink', 'removeStockLink', '../controllers/inventory.controller.js', { menuItemId: () => new mongoose.Types.ObjectId() }],
  ['saveAddonLinks', 'saveAddonLinks', '../controllers/inventory.controller.js', {}],
  ['removeAddonLink', 'removeAddonLink', '../controllers/inventory.controller.js', { label: () => 'Extra cheese' }],
  ['createPackagingRule', 'createPackagingRule', '../controllers/packagingRule.controller.js', {}],
  ['updatePackagingRule', 'updatePackagingRule', '../controllers/packagingRule.controller.js', { ruleId: () => new mongoose.Types.ObjectId() }],
  ['deletePackagingRule', 'deletePackagingRule', '../controllers/packagingRule.controller.js', { ruleId: () => new mongoose.Types.ObjectId() }],
];

function reqFor(restaurant, extraParams, { user, body } = {}) {
  const rid = String(restaurant._id);
  const params = { restaurantId: rid };
  for (const [key, make] of Object.entries(extraParams)) params[key] = String(make());
  return {
    params,
    query: {},
    body: body || {},
    user: { restaurantId: rid, role: 'owner', id: String(new mongoose.Types.ObjectId()), ...(user || {}) },
  };
}

describe('(S9) legacy inventory writes refuse a v2 outlet', () => {
  for (const [label, handlerName, modPath, extraParams] of HANDLERS) {
    it(`${label} refuses a v2 outlet with 409`, async () => {
      const restaurant = await v2Restaurant();
      const mod = await import(modPath);
      const res = mockRes();
      await mod[handlerName](reqFor(restaurant, extraParams), res, (e) => { throw e; });
      assert.equal(res.statusCode, 409, `${label}: expected 409, got ${res.statusCode} (${JSON.stringify(res.body)})`);
      // All 20 handlers in this file are NEW guards (brief Step 5) and must use
      // the exact shared message, not the inventory.controller.js default
      // ("...Record deliveries from Order supplies...") which is wrong for a
      // recipe/packaging/link/par endpoint. The 8 pre-existing guards
      // (stock-take, PO receive, quick-purchase, produce, waste, daily-stock x3)
      // keep their own messages and are covered by v2/legacyRefusal.test.js.
      assert.equal(res.body.error, 'This outlet is on the new inventory.', `${label}: wrong refusal message`);
    });
  }

  // An empty-body refusal proves the guard fires, but not that it fires before
  // any write — a handler that raced a write in before returning 409 would
  // still pass every case above. These two seed a real document, refuse the
  // write on a v2 outlet, then assert the document is untouched.
  it('deleteIngredient on a v2 outlet refuses with 409 and leaves the Ingredient in place', async () => {
    const restaurant = await v2Restaurant();
    const ing = await Ingredient.create({
      restaurantId: restaurant._id, name: 'Tomato', unit: 'kg', currentStock: 5,
    });
    const { deleteIngredient } = await import('../controllers/inventory.controller.js');
    const res = mockRes();
    await deleteIngredient(
      reqFor(restaurant, { ingredientId: () => ing._id }),
      res,
      (e) => { throw e; },
    );
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.error, 'This outlet is on the new inventory.');
    const stillThere = await Ingredient.findById(ing._id).lean();
    assert.ok(stillThere, 'the Ingredient must not have been deleted');
    assert.equal(stillThere.name, 'Tomato');
  });

  it('deletePackagingRule on a v2 outlet refuses with 409 and leaves the PackagingRule in place', async () => {
    const restaurant = await v2Restaurant();
    const rule = await PackagingRule.create({
      restaurantId: restaurant._id,
      name: 'Carry bag',
      scope: 'bill',
      items: [{ ingredientId: new mongoose.Types.ObjectId(), quantity: 1 }],
    });
    const { deletePackagingRule } = await import('../controllers/packagingRule.controller.js');
    const res = mockRes();
    await deletePackagingRule(
      reqFor(restaurant, { ruleId: () => rule._id }),
      res,
      (e) => { throw e; },
    );
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.error, 'This outlet is on the new inventory.');
    const stillThere = await PackagingRule.findById(rule._id).lean();
    assert.ok(stillThere, 'the PackagingRule must not have been deleted');
    assert.equal(stillThere.name, 'Carry bag');
  });

  for (const [label, handlerName, modPath, extraParams] of HANDLERS) {
    it(`${label} is not blocked on a legacy outlet (flag off)`, async () => {
      const restaurant = await legacyRestaurant();
      const mod = await import(modPath);
      const res = mockRes();
      let caughtErr = null;
      await mod[handlerName](reqFor(restaurant, extraParams), res, (e) => { caughtErr = e; });
      assert.equal(caughtErr, null, `${label}: must not error past the guard on a legacy outlet`);
      assert.notEqual(res.statusCode, 409, `${label}: must not be refused on a legacy outlet`);
    });
  }

  it('(legacy outlet) createIngredient with a valid body creates the ingredient (201)', async () => {
    const restaurant = await legacyRestaurant();
    const { createIngredient } = await import('../controllers/inventory.controller.js');
    const res = mockRes();
    await createIngredient(
      reqFor(restaurant, {}, { body: { name: 'Salt', unit: 'kg' } }),
      res,
      (e) => { throw e; },
    );
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    assert.equal(res.body.name, 'Salt');
    assert.equal(res.body.unit, 'kg');
  });

  for (const [label, handlerName, modPath, extraParams] of HANDLERS) {
    it(`${label}: a restaurant-id mismatch is rejected with 403 before the v2 flag is ever checked`, async () => {
      const restaurant = await v2Restaurant(); // v2 ON — a 409 here would mean the flag leaked
      const mod = await import(modPath);
      const res = mockRes();
      let caughtErr = null;
      const req = reqFor(restaurant, extraParams, { user: { restaurantId: String(new mongoose.Types.ObjectId()) } });
      await mod[handlerName](req, res, (e) => { caughtErr = e; });
      assert.ok(caughtErr, `${label}: must reject the mismatched caller via next(err), not fall through`);
      assert.equal(caughtErr.status, 403, `${label}: must reject with 403 (Forbidden)`);
      assert.notEqual(res.statusCode, 409, `${label}: must not reveal the outlet's v2 status to an unauthorized caller`);
    });
  }
});
