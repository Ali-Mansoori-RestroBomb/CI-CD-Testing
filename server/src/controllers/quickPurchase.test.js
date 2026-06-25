/**
 * Unit tests for quickPurchase controller.
 *
 * Mirrors the MongoMemoryServer-free harness in
 * src/services/stockMutator.service.test.js — stubs every Mongoose
 * model method that would hit the real DB via mock.method().
 *
 * Run:
 *   cd server && node --test src/controllers/quickPurchase.test.js
 */

import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import Ingredient from '../models/Ingredient.js';
import StockLog from '../models/StockLog.js';
import Recipe from '../models/Recipe.js';
import { quickPurchase } from './inventory.controller.js';

// ── Helpers ──────────────────────────────────────────────────────────────────

const RID = new mongoose.Types.ObjectId().toString();
const ING_ID = new mongoose.Types.ObjectId().toString();
const USER_ID = new mongoose.Types.ObjectId().toString();

function mockReq(overrides = {}) {
  return {
    params: { restaurantId: RID, ...overrides.params },
    body: { ...overrides.body },
    user: { id: USER_ID, restaurantId: RID, role: 'owner' },
  };
}

function mockRes() {
  const res = {};
  res.status = (code) => { res._status = code; return res; };
  res.json = (body) => { res._body = body; return res; };
  return res;
}

function fakeIng(currentStock = 10) {
  return { _id: ING_ID, restaurantId: RID, name: 'Whole Milk', unit: 'litre', currentStock, costPerUnit: 50 };
}

// Chainable helper: returns an object with .select() → .lean() returning docs
function selectLean(docs) {
  return { select: () => ({ lean: async () => docs }) };
}

// Plain lean helper for Recipe.find
function lean(docs) {
  return { lean: async () => docs };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('quickPurchase controller', () => {
  it('(a) increments currentStock by qty and writes a StockLog with type=purchase', async () => {
    const capturedBulk = [];
    const capturedLogs = [];

    // Ingredient.findOne: existence check + final fetch
    let findOneCount = 0;
    const findOneSpy = mock.method(Ingredient, 'findOne', async () => {
      findOneCount++;
      return fakeIng(findOneCount === 1 ? 10 : 15);
    });

    // Ingredient.find: called inside updateIngredientStock for prior lookup
    // and for recomputeAvailability.  Always return empty so no availability pass runs.
    const ingFindSpy = mock.method(Ingredient, 'find', () => selectLean([]));

    // bulkWrite: capture the stock $inc ops
    const ingBulkSpy = mock.method(Ingredient, 'bulkWrite', async (ops) => {
      capturedBulk.push(...ops);
      return { modifiedCount: ops.length };
    });

    // StockLog: capture the log rows
    const logSpy = mock.method(StockLog, 'insertMany', async (rows) => {
      capturedLogs.push(...rows);
      return rows;
    });

    // Recipe.find: no recipes → no availability recompute
    const recipeSpy = mock.method(Recipe, 'find', () => lean([]));

    // Ingredient.updateOne: no unitCost in body — but stub it anyway just in case
    const updateOneSpy = mock.method(Ingredient, 'updateOne', async () => ({ modifiedCount: 1 }));

    try {
      const req = mockReq({ body: { ingredientId: ING_ID, quantity: 5 } });
      const res = mockRes();
      await quickPurchase(req, res, (err) => { throw err; });

      // bulkWrite must have been called (the $inc path inside updateIngredientStock)
      assert.ok(capturedBulk.length > 0, 'bulkWrite should be called');
      const op = capturedBulk[0].updateOne.update;
      assert.ok(
        op.$inc?.currentStock !== undefined || op.$set?.currentStock !== undefined,
        'should write currentStock via bulkWrite'
      );

      // StockLog type must be 'purchase' (source=purchase_order → sourceToLogType = purchase)
      assert.ok(capturedLogs.length > 0, 'StockLog.insertMany must be called');
      assert.equal(capturedLogs[0].type, 'purchase', 'StockLog.type must equal "purchase"');

      // Response body must be the updated ingredient
      assert.ok(res._body, 'response body must exist');
      assert.equal(res._status, undefined, 'should not set a 4xx/5xx status');
    } finally {
      findOneSpy.mock.restore();
      ingFindSpy.mock.restore();
      ingBulkSpy.mock.restore();
      logSpy.mock.restore();
      recipeSpy.mock.restore();
      updateOneSpy.mock.restore();
    }
  });

  it('(b) passing unitCost causes Ingredient.updateOne to set costPerUnit', async () => {
    const capturedSetOps = [];

    const findOneSpy = mock.method(Ingredient, 'findOne', async () => fakeIng(10));
    const ingFindSpy = mock.method(Ingredient, 'find', () => selectLean([]));
    const ingBulkSpy = mock.method(Ingredient, 'bulkWrite', async () => ({ modifiedCount: 1 }));
    const logSpy = mock.method(StockLog, 'insertMany', async (rows) => rows);
    const recipeSpy = mock.method(Recipe, 'find', () => lean([]));
    const updateOneSpy = mock.method(Ingredient, 'updateOne', async (_filter, update) => {
      capturedSetOps.push(update);
      return { modifiedCount: 1 };
    });

    try {
      const req = mockReq({ body: { ingredientId: ING_ID, quantity: 3, unitCost: 75 } });
      const res = mockRes();
      await quickPurchase(req, res, (err) => { throw err; });

      assert.ok(capturedSetOps.length > 0, 'Ingredient.updateOne should be called when unitCost is provided');
      assert.equal(capturedSetOps[0].$set?.costPerUnit, 75, 'costPerUnit should be set to 75');
    } finally {
      findOneSpy.mock.restore();
      ingFindSpy.mock.restore();
      ingBulkSpy.mock.restore();
      logSpy.mock.restore();
      recipeSpy.mock.restore();
      updateOneSpy.mock.restore();
    }
  });

  it('(c) quantity <= 0 returns 400 without touching the DB', async () => {
    const findOneSpy = mock.method(Ingredient, 'findOne', async () => fakeIng(10));
    const bulkSpy = mock.method(Ingredient, 'bulkWrite', async () => { throw new Error('must not call bulkWrite'); });
    const logSpy = mock.method(StockLog, 'insertMany', async () => { throw new Error('must not call insertMany'); });

    try {
      for (const badQty of [0, -1, -100]) {
        const req = mockReq({ body: { ingredientId: ING_ID, quantity: badQty } });
        const res = mockRes();
        await quickPurchase(req, res, (err) => { throw err; });
        assert.equal(res._status, 400, `qty=${badQty} should return HTTP 400`);
        assert.ok(
          res._body?.error?.includes('greater than 0'),
          `qty=${badQty}: error message must mention "greater than 0"`
        );
      }
    } finally {
      findOneSpy.mock.restore();
      bulkSpy.mock.restore();
      logSpy.mock.restore();
    }
  });

  it('(d) missing ingredientId returns 400', async () => {
    const req = mockReq({ body: { quantity: 5 } });
    const res = mockRes();
    await quickPurchase(req, res, (err) => { throw err; });
    assert.equal(res._status, 400);
    assert.ok(res._body?.error?.includes('ingredientId'));
  });

  it('(e) non-existent ingredient returns 404', async () => {
    const findOneSpy = mock.method(Ingredient, 'findOne', async () => null);
    try {
      const req = mockReq({ body: { ingredientId: ING_ID, quantity: 5 } });
      const res = mockRes();
      await quickPurchase(req, res, (err) => { throw err; });
      assert.equal(res._status, 404);
    } finally {
      findOneSpy.mock.restore();
    }
  });
});
