/**
 * Pack-size receiving — integration test (TDD).
 *
 * Verifies that receivePurchaseOrder converts purchase-unit quantities to
 * stock-unit quantities via Ingredient.purchase.stockPerUnit BEFORE handing
 * off to updateIngredientStock. Three cases:
 *
 *   A. receivedUnit:'purchase', stockPerUnit:9.6  →  delta = qty × 9.6
 *   B. receivedUnit absent (legacy)               →  delta = qty (unchanged)
 *   C. receivedUnit:'purchase' but NO stockPerUnit →  falls back to raw qty
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *   node --test src/controllers/packSizeReceive.test.js
 */

import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// ── constants ──────────────────────────────────────────────────────────────────
const PACK_SPU = 9.6; // stockPerUnit for the main ingredient

// ── helpers ───────────────────────────────────────────────────────────────────

function mockRes() {
  const res = {};
  res.status = (code) => { res._status = code; return res; };
  res.json   = (body)  => { res._body  = body;  return res; };
  return res;
}

function mockReq({ restaurantId, userId, poId, items }) {
  return {
    params: { restaurantId: restaurantId.toString(), poId: poId.toString() },
    body: { items },
    user: { id: userId.toString(), restaurantId: restaurantId.toString(), role: 'owner' },
  };
}

// ── suite ─────────────────────────────────────────────────────────────────────

describe('receivePurchaseOrder — pack-size conversion', () => {
  let mongoServer;
  let Ingredient, PurchaseOrder, StockLog;
  let receivePurchaseOrder;
  let restaurantId, userId;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Ingredient    = (await import('../models/Ingredient.js')).default;
    PurchaseOrder = (await import('../models/PurchaseOrder.js')).default;
    StockLog      = (await import('../models/StockLog.js')).default;
    ({ receivePurchaseOrder } = await import('./inventory.controller.js'));

    restaurantId = new mongoose.Types.ObjectId();
    userId       = new mongoose.Types.ObjectId();
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      Ingredient.deleteMany({}),
      PurchaseOrder.deleteMany({}),
      StockLog.deleteMany({}),
    ]);
  });

  // ── helper: create an ingredient + PO ──────────────────────────────────────

  async function seedIngredient({ withPackSize = true } = {}) {
    const purchaseField = withPackSize
      ? { unit: 'bag', stockPerUnit: PACK_SPU, packLabel: '9.6kg sack' }
      : {};
    return Ingredient.create({
      restaurantId,
      name: 'Flour',
      unit: 'kg',
      currentStock: 0,
      purchase: purchaseField,
    });
  }

  async function seedPO(ingredientId, orderedQty = 10) {
    return PurchaseOrder.create({
      restaurantId,
      status: 'sent',
      items: [{ ingredientId, orderedQty, unitCost: 50 }],
    });
  }

  // ── A: purchase unit with stockPerUnit  ────────────────────────────────────
  it('(A) multiplies receivedQty by stockPerUnit when receivedUnit=purchase', async () => {
    const ing = await seedIngredient({ withPackSize: true });
    const po  = await seedPO(ing._id, 10);

    const req = mockReq({
      restaurantId,
      userId,
      poId: po._id,
      items: [{ ingredientId: ing._id.toString(), receivedQty: 2, receivedUnit: 'purchase' }],
    });
    const res = mockRes();
    await receivePurchaseOrder(req, res, (err) => { throw err; });

    assert.equal(res._status, undefined, 'should not set error status');
    assert.ok(res._body, 'should return PO doc');

    // verify the StockLog delta = 2 × 9.6 = 19.2
    const logs = await StockLog.find({ restaurantId }).lean();
    assert.equal(logs.length, 1, 'exactly one StockLog row');
    assert.equal(logs[0].quantity, 19.2, `expected delta 19.2, got ${logs[0].quantity}`);

    // verify ingredient currentStock rose by 19.2
    const fresh = await Ingredient.findById(ing._id).lean();
    assert.equal(fresh.currentStock, 19.2);
  });

  // ── B: no receivedUnit — legacy behaviour (stock units, unchanged) ──────────
  it('(B) uses raw receivedQty when receivedUnit is absent (backward-compat)', async () => {
    const ing = await seedIngredient({ withPackSize: true });
    const po  = await seedPO(ing._id, 10);

    const req = mockReq({
      restaurantId,
      userId,
      poId: po._id,
      items: [{ ingredientId: ing._id.toString(), receivedQty: 5 }], // no receivedUnit
    });
    const res = mockRes();
    await receivePurchaseOrder(req, res, (err) => { throw err; });

    const logs = await StockLog.find({ restaurantId }).lean();
    assert.equal(logs.length, 1);
    assert.equal(logs[0].quantity, 5, `expected delta 5, got ${logs[0].quantity}`);

    const fresh = await Ingredient.findById(ing._id).lean();
    assert.equal(fresh.currentStock, 5);
  });

  // ── C: receivedUnit='purchase' but ingredient has no stockPerUnit → fallback ─
  it('(C) falls back to raw receivedQty when receivedUnit=purchase but no stockPerUnit', async () => {
    const ing = await seedIngredient({ withPackSize: false });
    const po  = await seedPO(ing._id, 10);

    const req = mockReq({
      restaurantId,
      userId,
      poId: po._id,
      items: [{ ingredientId: ing._id.toString(), receivedQty: 3, receivedUnit: 'purchase' }],
    });
    const res = mockRes();
    await receivePurchaseOrder(req, res, (err) => { throw err; });

    const logs = await StockLog.find({ restaurantId }).lean();
    assert.equal(logs.length, 1);
    assert.equal(logs[0].quantity, 3, `expected delta 3 (fallback), got ${logs[0].quantity}`);

    const fresh = await Ingredient.findById(ing._id).lean();
    assert.equal(fresh.currentStock, 3);
  });
});
