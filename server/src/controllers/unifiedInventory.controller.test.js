/**
 * Unified inventory endpoint — unit tests.
 *
 * Mocks each Mongoose model + brainClient so the controller runs without I/O.
 * Verifies response shape, linkedDishes + maxServable computation, DailyStock
 * passthrough, Growth+ brain-column gating, and the date default.
 */
import { describe, it, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';

import Ingredient from '../models/Ingredient.js';
import Recipe from '../models/Recipe.js';
import DailyStock from '../models/DailyStock.js';
import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';
import { brain } from '../services/brainClient.js';
import { __clearFlagCache } from '../services/v2/inventoryFlag.js';

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
  };
}
function mockReq({ rid = 'r1', query = {}, role = 'owner' } = {}) {
  return {
    params: { restaurantId: rid },
    query,
    user: { role, restaurantId: rid, id: 'u1' },
  };
}

function lean(docs) {
  return { lean: async () => docs };
}
function selectLean(docs) {
  return { select: () => ({ lean: async () => docs }) };
}
function findOneLean(doc) {
  return { lean: async () => doc };
}
function findByIdSelectLean(doc) {
  return { select: () => ({ lean: async () => doc }) };
}

describe('unifiedInventory.controller getUnifiedInventory', () => {
  let getUnifiedInventory;

  before(async () => {
    ({ getUnifiedInventory } = await import('./unifiedInventory.controller.js'));
  });

  // isInventoryV2 caches its answer for 30s keyed by restaurantId; every test in
  // this file uses rid 'r1', so a stale cache entry from one test would leak
  // into the next. Clear it before each test the way the flag's own tests do.
  beforeEach(() => { __clearFlagCache(); });

  it('refuses a v2 outlet with 409 and never touches the legacy models', async () => {
    const restaurant = { _id: 'r1', plan: { tier: 'growth', isActive: true }, flags: { inventoryV2: true } };
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean(restaurant));
    const ingSpy = mock.method(Ingredient, 'find', () => selectLean([]));
    const recSpy = mock.method(Recipe, 'find', () => selectLean([]));

    try {
      const res = mockRes();
      await getUnifiedInventory(mockReq(), res, (e) => { throw e; });
      assert.equal(res.statusCode, 409);
      assert.deepEqual(res.body, { error: 'This outlet is on the new inventory. Use All stock.' });
      assert.equal(ingSpy.mock.callCount(), 0);
      assert.equal(recSpy.mock.callCount(), 0);
    } finally {
      restSpy.mock.restore();
      ingSpy.mock.restore();
      recSpy.mock.restore();
    }
  });

  it('returns composed shape with linkedDishes + maxServable + summary', async () => {
    const restaurant = { _id: 'r1', plan: { tier: 'starter', isActive: true } };  // no brain feature
    const ing1 = {
      _id: 'i1', name: 'Paneer', unit: 'kg', category: 'Dairy',
      currentStock: 5, minimumStock: 2,
      suggestedMinimumStock: 4, costPerUnit: 300,
    };
    const ing2 = {
      _id: 'i2', name: 'Tomato', unit: 'kg', category: 'Produce',
      currentStock: 1, minimumStock: 3, costPerUnit: 40,
    };
    const mi1 = { _id: 'm1', name: 'Paneer Tikka', isAvailable: true, availabilityMode: 'auto' };
    const mi2 = { _id: 'm2', name: 'Sold-out dish', isAvailable: false, availabilityMode: 'auto' };
    const recipes = [
      { menuItemId: 'm1', ingredients: [{ ingredientId: 'i1', quantity: 0.5 }] },
      { menuItemId: 'm2', ingredients: [{ ingredientId: 'i2', quantity: 0.2 }] },
    ];

    const ingSpy = mock.method(Ingredient, 'find', () => selectLean([ing1, ing2]));
    const recSpy = mock.method(Recipe, 'find', () => selectLean(recipes));
    const dsSpy = mock.method(DailyStock, 'findOne', () => findOneLean(null));
    const miSpy = mock.method(MenuItem, 'find', () => selectLean([mi1, mi2]));
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean(restaurant));

    try {
      const res = mockRes();
      await getUnifiedInventory(mockReq(), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);

      const body = res.body;
      assert.equal(body.ingredients.length, 2);
      const paneer = body.ingredients.find((x) => x._id === 'i1');
      assert.equal(paneer.linkedDishes.length, 1);
      assert.equal(paneer.linkedDishes[0].maxServable, Math.floor(5 / 0.5)); // 10
      assert.equal(paneer.suggestedMinimumStock, 4);

      const tomato = body.ingredients.find((x) => x._id === 'i2');
      assert.equal(tomato.linkedDishes[0].isAvailable, false);

      assert.equal(body.summary.totalIngredients, 2);
      assert.equal(body.summary.belowPar, 1); // tomato
      assert.equal(body.summary.dishesAffected, 1); // sold-out dish
      assert.equal(body.summary.brainEnabled, false);
      assert.ok(body.date);
    } finally {
      ingSpy.mock.restore();
      recSpy.mock.restore();
      dsSpy.mock.restore();
      miSpy.mock.restore();
      restSpy.mock.restore();
    }
  });

  it('attaches expectedStockNow when Growth+ and brain returns data', async () => {
    const restaurant = { _id: 'r1', plan: { tier: 'growth', isActive: true } };
    const ing = { _id: 'i1', name: 'Paneer', unit: 'kg', currentStock: 5 };

    const ingSpy = mock.method(Ingredient, 'find', () => selectLean([ing]));
    const recSpy = mock.method(Recipe, 'find', () => selectLean([]));
    const dsSpy = mock.method(DailyStock, 'findOne', () => findOneLean(null));
    const miSpy = mock.method(MenuItem, 'find', () => selectLean([]));
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean(restaurant));
    const brainSpy = mock.method(brain, 'expectedStock', async () => ({
      as_of: new Date().toISOString(),
      items: [{ ingredient_id: 'i1', expected_stock_now: 4.2, confidence: 'high', likely_variance: false }],
    }));

    try {
      const res = mockRes();
      await getUnifiedInventory(mockReq(), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.summary.brainEnabled, true);
      assert.equal(res.body.ingredients[0].expectedStockNow, 4.2);
      assert.equal(res.body.ingredients[0].expectedConfidence, 'high');
    } finally {
      ingSpy.mock.restore();
      recSpy.mock.restore();
      dsSpy.mock.restore();
      miSpy.mock.restore();
      restSpy.mock.restore();
      brainSpy.mock.restore();
    }
  });

  it('returns null expectedStockNow when brain is offline', async () => {
    const restaurant = { _id: 'r1', plan: { tier: 'growth', isActive: true } };
    const ing = { _id: 'i1', name: 'Paneer', unit: 'kg', currentStock: 5 };

    const ingSpy = mock.method(Ingredient, 'find', () => selectLean([ing]));
    const recSpy = mock.method(Recipe, 'find', () => selectLean([]));
    const dsSpy = mock.method(DailyStock, 'findOne', () => findOneLean(null));
    const miSpy = mock.method(MenuItem, 'find', () => selectLean([]));
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean(restaurant));
    const brainSpy = mock.method(brain, 'expectedStock', async () => { throw new Error('brain down'); });

    try {
      const res = mockRes();
      await getUnifiedInventory(mockReq(), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.ingredients[0].expectedStockNow, null);
    } finally {
      ingSpy.mock.restore();
      recSpy.mock.restore();
      dsSpy.mock.restore();
      miSpy.mock.restore();
      restSpy.mock.restore();
      brainSpy.mock.restore();
    }
  });

  it('passes through DailyStock entry into dailyRegister', async () => {
    const restaurant = { _id: 'r1', plan: { tier: 'starter', isActive: true } };
    const ing = { _id: 'i1', name: 'Paneer', unit: 'kg', currentStock: 5 };
    const dailyStockDoc = {
      status: 'draft',
      entries: [{ ingredientId: 'i1', openingStock: 10, systemExpected: 7, closingStock: 6, variance: -1, varianceReason: 'wastage', varianceNote: null }],
    };

    const ingSpy = mock.method(Ingredient, 'find', () => selectLean([ing]));
    const recSpy = mock.method(Recipe, 'find', () => selectLean([]));
    const dsSpy = mock.method(DailyStock, 'findOne', () => findOneLean(dailyStockDoc));
    const miSpy = mock.method(MenuItem, 'find', () => selectLean([]));
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean(restaurant));

    try {
      const res = mockRes();
      await getUnifiedInventory(mockReq(), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      const row = res.body.ingredients[0];
      assert.equal(row.dailyRegister.openingStock, 10);
      assert.equal(row.dailyRegister.variance, -1);
      assert.equal(row.dailyRegister.varianceReason, 'wastage');
      assert.equal(res.body.summary.dailyStockStatus, 'draft');
    } finally {
      ingSpy.mock.restore();
      recSpy.mock.restore();
      dsSpy.mock.restore();
      miSpy.mock.restore();
      restSpy.mock.restore();
    }
  });

  it('rejects wrong-restaurant with 403', async () => {
    const res = mockRes();
    const req = mockReq({ rid: 'r1' });
    req.user.restaurantId = 'other';
    await getUnifiedInventory(req, res, (err) => {
      assert.equal(err?.status, 403);
    });
  });

  it('400s on invalid date', async () => {
    // isInventoryV2 now runs before the date check (Slice 8a), so a legacy
    // restaurant lookup has to be mocked here too, or this would hit real Mongo.
    const restaurant = { _id: 'r1', plan: { tier: 'starter', isActive: true } };
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean(restaurant));
    const ingSpy = mock.method(Ingredient, 'find', () => selectLean([]));
    try {
      const res = mockRes();
      await getUnifiedInventory(mockReq({ query: { date: 'not-a-date' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 400);
    } finally {
      restSpy.mock.restore();
      ingSpy.mock.restore();
    }
  });
});
