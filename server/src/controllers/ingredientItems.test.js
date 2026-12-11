/**
 * Tests for createIngredient / updateIngredient — field persistence and
 * kind:'made' validation in inventory.controller.js
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *     node --test src/controllers/ingredientItems.test.js
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
    instance: { launchTimeout: 60000 },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'ingredientItemsCtrlTest' });
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

// ── helpers ──────────────────────────────────────────────────────────────────

function mockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
  };
  return res;
}

function mockReq({ restaurantId, body = {}, params = {}, user = null } = {}) {
  const rid = restaurantId?.toString() ?? new mongoose.Types.ObjectId().toString();
  return {
    params: { restaurantId: rid, ...params },
    body,
    user: user ?? { restaurantId: rid, role: 'owner' },
  };
}

// ── tests ─────────────────────────────────────────────────────────────────────

describe('createIngredient', () => {
  let ctrl;
  let Ingredient;
  const rid = new mongoose.Types.ObjectId();

  before(async () => {
    Ingredient = (await import('../models/Ingredient.js')).default;
    ctrl = await import('./inventory.controller.js');
  });

  it('persists kind:"made" + productionRecipe for a valid made ingredient', async () => {
    const componentId = new mongoose.Types.ObjectId();
    const req = mockReq({
      restaurantId: rid,
      body: {
        name: 'House Sauce',
        unit: 'L',
        kind: 'made',
        productionRecipe: {
          components: [{ ingredientId: componentId, quantity: 0.5 }],
          batchYield: 2,
        },
      },
    });
    const res = mockRes();
    await ctrl.createIngredient(req, res, (err) => { throw err; });
    assert.equal(res.statusCode, 201, `expected 201, got ${res.statusCode}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.kind, 'made');
    assert.equal(res.body.productionRecipe.batchYield, 2);
    assert.equal(res.body.productionRecipe.components.length, 1);

    // Verify persisted to DB
    const found = await Ingredient.findById(res.body._id).lean();
    assert.equal(found.kind, 'made');
    assert.equal(found.productionRecipe.batchYield, 2);
  });

  it('returns 400 when kind:"made" has empty components', async () => {
    const req = mockReq({
      restaurantId: rid,
      body: {
        name: 'Invalid Made',
        unit: 'kg',
        kind: 'made',
        productionRecipe: { components: [], batchYield: 1 },
      },
    });
    const res = mockRes();
    await ctrl.createIngredient(req, res, (err) => { throw err; });
    assert.equal(res.statusCode, 400);
    assert.ok(res.body.error, 'should have an error message');
  });

  it('returns 400 when kind:"made" has batchYield 0', async () => {
    const componentId = new mongoose.Types.ObjectId();
    const req = mockReq({
      restaurantId: rid,
      body: {
        name: 'Zero Yield',
        unit: 'kg',
        kind: 'made',
        productionRecipe: {
          components: [{ ingredientId: componentId, quantity: 1 }],
          batchYield: 0,
        },
      },
    });
    const res = mockRes();
    await ctrl.createIngredient(req, res, (err) => { throw err; });
    assert.equal(res.statusCode, 400);
    assert.ok(res.body.error, 'should have an error message');
  });

  it('persists purchase + isPackaging:true for a bought packaging ingredient', async () => {
    const req = mockReq({
      restaurantId: rid,
      body: {
        name: 'Takeaway Box',
        unit: 'pcs',
        kind: 'bought',
        isPackaging: true,
        purchase: { unit: 'box', stockPerUnit: 50, packLabel: '50-pack' },
      },
    });
    const res = mockRes();
    await ctrl.createIngredient(req, res, (err) => { throw err; });
    assert.equal(res.statusCode, 201, `expected 201, got ${res.statusCode}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.isPackaging, true);
    assert.equal(res.body.purchase.unit, 'box');
    assert.equal(res.body.purchase.stockPerUnit, 50);

    // Verify persisted
    const found = await Ingredient.findById(res.body._id).lean();
    assert.equal(found.isPackaging, true);
    assert.equal(found.purchase.unit, 'box');
    assert.equal(found.purchase.stockPerUnit, 50);
  });

  it('bought ingredients unaffected — defaults kind:bought, isPackaging:false', async () => {
    const req = mockReq({
      restaurantId: rid,
      body: { name: 'Plain Flour', unit: 'kg' },
    });
    const res = mockRes();
    await ctrl.createIngredient(req, res, (err) => { throw err; });
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.kind, 'bought');
    assert.equal(res.body.isPackaging, false);
  });
});

describe('updateIngredient', () => {
  let ctrl;
  let Ingredient;
  const rid = new mongoose.Types.ObjectId();

  before(async () => {
    Ingredient = (await import('../models/Ingredient.js')).default;
    ctrl = await import('./inventory.controller.js');
  });

  it('returns 400 when updating to kind:"made" with empty components', async () => {
    const ing = await Ingredient.create({ restaurantId: rid, name: 'UpdTest', unit: 'kg', kind: 'bought' });
    const req = mockReq({
      restaurantId: rid,
      params: { ingredientId: ing._id.toString() },
      body: {
        kind: 'made',
        productionRecipe: { components: [], batchYield: 1 },
      },
    });
    const res = mockRes();
    await ctrl.updateIngredient(req, res, (err) => { throw err; });
    assert.equal(res.statusCode, 400);
    assert.ok(res.body.error);
  });

  it('persists purchase fields on update', async () => {
    const ing = await Ingredient.create({ restaurantId: rid, name: 'UpdBought', unit: 'pcs', kind: 'bought' });
    const req = mockReq({
      restaurantId: rid,
      params: { ingredientId: ing._id.toString() },
      body: { isPackaging: true, purchase: { unit: 'carton', stockPerUnit: 12 } },
    });
    const res = mockRes();
    await ctrl.updateIngredient(req, res, (err) => { throw err; });
    assert.equal(res.statusCode, 200);

    const found = await Ingredient.findById(ing._id).lean();
    assert.equal(found.isPackaging, true);
    assert.equal(found.purchase.unit, 'carton');
    assert.equal(found.purchase.stockPerUnit, 12);
  });
});
