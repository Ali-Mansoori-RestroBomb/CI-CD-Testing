/**
 * TDD: make-batch (production) endpoint
 * Tests the produce() controller function in inventory.controller.js
 *
 * Run: cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/produce.test.js
 */

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod;
before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || '/opt/homebrew/bin/mongod' },
  });
  await mongoose.connect(mongod.getUri());
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

describe('produce endpoint', () => {
  let Ingredient, StockLog, produce;
  // Use a stable restaurantId for all tests; assertRestaurantMatch checks req.user.restaurantId === req.params.restaurantId
  const restaurantId = new mongoose.Types.ObjectId().toString();

  before(async () => {
    const ingMod = await import('../models/Ingredient.js');
    Ingredient = ingMod.default;
    const slMod = await import('../models/StockLog.js');
    StockLog = slMod.default;
    const ctrlMod = await import('./inventory.controller.js');
    produce = ctrlMod.produce;
  });

  beforeEach(async () => {
    await Ingredient.deleteMany({});
    await StockLog.deleteMany({});
  });

  // ── Helper: build a mock req/res/next triple ──
  function makeReq(params, body) {
    return {
      params: { restaurantId, ...params },
      body,
      user: { id: new mongoose.Types.ObjectId().toString(), restaurantId },
    };
  }

  function makeRes() {
    const res = { _status: 200, _body: null };
    res.status = (code) => { res._status = code; return res; };
    res.json = (body) => { res._body = body; return res; };
    return res;
  }

  async function callProduce(params, body) {
    const req = makeReq(params, body);
    const res = makeRes();
    let nextErr = null;
    await produce(req, res, (err) => { nextErr = err; });
    return { res, nextErr };
  }

  test('batches=0 → 400', async () => {
    const ingId = new mongoose.Types.ObjectId();
    await Ingredient.create({
      _id: ingId,
      restaurantId,
      name: 'TestMade',
      unit: 'ml',
      kind: 'made',
      currentStock: 0,
      productionRecipe: {
        components: [{ ingredientId: new mongoose.Types.ObjectId(), quantity: 1 }],
        batchYield: 5,
      },
    });
    const { res } = await callProduce({ id: ingId.toString() }, { batches: 0 });
    assert.equal(res._status, 400);
    assert.ok(res._body.error);
  });

  test('negative batches → 400', async () => {
    const ingId = new mongoose.Types.ObjectId();
    await Ingredient.create({
      _id: ingId,
      restaurantId,
      name: 'TestMade2',
      unit: 'ml',
      kind: 'made',
      currentStock: 0,
      productionRecipe: {
        components: [{ ingredientId: new mongoose.Types.ObjectId(), quantity: 1 }],
        batchYield: 5,
      },
    });
    const { res } = await callProduce({ id: ingId.toString() }, { batches: -2 });
    assert.equal(res._status, 400);
  });

  test('non-made item (kind=bought) → 400', async () => {
    const ingId = new mongoose.Types.ObjectId();
    await Ingredient.create({
      _id: ingId,
      restaurantId,
      name: 'BoughtItem',
      unit: 'kg',
      kind: 'bought',
      currentStock: 10,
    });
    const { res } = await callProduce({ id: ingId.toString() }, { batches: 1 });
    assert.equal(res._status, 400);
    assert.ok(/made/i.test(res._body.error));
  });

  test('missing productionRecipe components → 400', async () => {
    const ingId = new mongoose.Types.ObjectId();
    await Ingredient.create({
      _id: ingId,
      restaurantId,
      name: 'MadeNoRecipe',
      unit: 'ml',
      kind: 'made',
      currentStock: 0,
    });
    const { res } = await callProduce({ id: ingId.toString() }, { batches: 1 });
    assert.equal(res._status, 400);
  });

  test('item not found → 404', async () => {
    const { res } = await callProduce({ id: new mongoose.Types.ObjectId().toString() }, { batches: 1 });
    assert.equal(res._status, 404);
  });

  test('produce({batches:2}) → components deducted, made item increased, costPerUnit refreshed', async () => {
    // Setup: component A (stock=10, cost=5), B (stock=10, cost=3)
    // productionRecipe: A×3, B×2, batchYield=6
    // 2 batches: A: 10 - 6 = 4; B: 10 - 4 = 6; made: 0 + 12
    // costPerUnit = (3*5 + 2*3) / 6 = (15+6)/6 = 3.5
    const aId = new mongoose.Types.ObjectId();
    const bId = new mongoose.Types.ObjectId();
    const madeId = new mongoose.Types.ObjectId();

    await Ingredient.create([
      { _id: aId, restaurantId, name: 'CompA', unit: 'g', kind: 'bought', currentStock: 10, costPerUnit: 5 },
      { _id: bId, restaurantId, name: 'CompB', unit: 'g', kind: 'bought', currentStock: 10, costPerUnit: 3 },
      {
        _id: madeId,
        restaurantId,
        name: 'MadeItem',
        unit: 'ml',
        kind: 'made',
        currentStock: 0,
        costPerUnit: 0,
        productionRecipe: {
          components: [
            { ingredientId: aId, quantity: 3 },
            { ingredientId: bId, quantity: 2 },
          ],
          batchYield: 6,
        },
      },
    ]);

    const { res, nextErr } = await callProduce({ id: madeId.toString() }, { batches: 2 });

    assert.ifError(nextErr);
    assert.equal(res._status, 200);

    // Verify stock levels
    const a = await Ingredient.findById(aId).lean();
    const b = await Ingredient.findById(bId).lean();
    const made = await Ingredient.findById(madeId).lean();

    assert.equal(a.currentStock, 4, 'Component A should drop from 10 to 4 (3×2=6 consumed)');
    assert.equal(b.currentStock, 6, 'Component B should drop from 10 to 6 (2×2=4 consumed)');
    assert.equal(made.currentStock, 12, 'Made item should rise by 2×6=12');

    // Verify costPerUnit refreshed: (3*5 + 2*3) / 6 = 21/6 = 3.5
    assert.ok(Math.abs(made.costPerUnit - 3.5) < 0.001, `costPerUnit should be 3.5, got ${made.costPerUnit}`);

    // Verify StockLog: production log for made item
    const productionLog = await StockLog.findOne({ ingredientId: madeId, type: 'production' }).lean();
    assert.ok(productionLog, 'StockLog with type=production must exist for the made item');
    assert.equal(productionLog.quantity, 12);
    assert.equal(
      productionLog.referenceId?.toString(),
      madeId.toString(),
      'production StockLog must have referenceId equal to the made item _id',
    );

    // Verify StockLog: consumption logs for components
    const consumptionLogA = await StockLog.findOne({ ingredientId: aId, type: 'consumption' }).lean();
    assert.ok(consumptionLogA, 'StockLog with type=consumption must exist for component A');
    assert.equal(consumptionLogA.quantity, -6);
    assert.equal(
      consumptionLogA.referenceId?.toString(),
      madeId.toString(),
      'consumption StockLog for component A must have referenceId equal to the made item _id',
    );

    const consumptionLogB = await StockLog.findOne({ ingredientId: bId, type: 'consumption' }).lean();
    assert.ok(consumptionLogB, 'StockLog with type=consumption must exist for component B');
    assert.equal(consumptionLogB.quantity, -4);
    assert.equal(
      consumptionLogB.referenceId?.toString(),
      madeId.toString(),
      'consumption StockLog for component B must have referenceId equal to the made item _id',
    );
  });

  test('response body contains the updated made item', async () => {
    const aId = new mongoose.Types.ObjectId();
    const madeId = new mongoose.Types.ObjectId();

    await Ingredient.create([
      { _id: aId, restaurantId, name: 'CompA2', unit: 'g', kind: 'bought', currentStock: 20, costPerUnit: 10 },
      {
        _id: madeId,
        restaurantId,
        name: 'MadeItem2',
        unit: 'ml',
        kind: 'made',
        currentStock: 5,
        costPerUnit: 0,
        productionRecipe: {
          components: [{ ingredientId: aId, quantity: 4 }],
          batchYield: 8,
        },
      },
    ]);

    const { res } = await callProduce({ id: madeId.toString() }, { batches: 1 });
    assert.equal(res._status, 200);
    assert.equal(res._body._id.toString(), madeId.toString());
    assert.equal(res._body.currentStock, 13); // 5 + 1×8
    // costPerUnit = (4*10)/8 = 5
    assert.ok(Math.abs(res._body.costPerUnit - 5) < 0.001);
  });
});
