/**
 * Regression: the daily stock-take's "In stock" (entry.systemExpected) must equal the
 * live Ingredient.currentStock — the single source of truth — NOT a re-sum of the whole
 * StockLog ledger, which drifts from currentStock and made the stock-take disagree with
 * the All Stock page (e.g. All Stock 2.9 L vs stock-take 31.05 L for the same milk).
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, getDailyStock, Ingredient, StockLog;

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Ingredient } = await import('../models/Ingredient.js'));
  ({ default: StockLog } = await import('../models/StockLog.js'));
  await import('../models/DailyStock.js');
  await import('../models/IngredientCategory.js');
  ({ getDailyStock } = await import('./dailyStock.controller.js'));
});

after(async () => {
  await mongoose.disconnect();
  await mem.stop();
});

beforeEach(async () => {
  for (const coll of Object.values(mongoose.connection.collections)) {
    await coll.deleteMany({});
  }
});

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}

describe('getDailyStock — systemExpected anchors to currentStock', () => {
  it('reports currentStock (2.9), not the drifted StockLog ledger sum (31.05)', async () => {
    const rid = new mongoose.Types.ObjectId();
    const ing = await Ingredient.create({
      restaurantId: rid, name: 'Whole Milk', unit: 'litre', currentStock: 2.9, isActive: true,
    });
    // A ledger that sums to 31.05 — historically drifted from the 2.9 source of truth.
    await StockLog.create([
      { restaurantId: rid, ingredientId: ing._id, type: 'purchase', quantity: 86.58 },
      { restaurantId: rid, ingredientId: ing._id, type: 'consumption', quantity: -65.36 },
      { restaurantId: rid, ingredientId: ing._id, type: 'waste', quantity: -0.42 },
      { restaurantId: rid, ingredientId: ing._id, type: 'adjustment', quantity: 10.25 },
    ]);

    const req = {
      params: { restaurantId: String(rid), date: '2026-07-02' },
      user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), role: 'owner' },
    };
    const res = mockRes();
    await getDailyStock(req, res, (e) => { if (e) throw e; });

    assert.equal(res.statusCode, 200, `got ${res.statusCode}: ${JSON.stringify(res.body)}`);
    const entry = res.body.entries.find((e) => e.ingredientName === 'Whole Milk');
    assert.ok(entry, 'Whole Milk entry present');
    assert.equal(entry.systemExpected, 2.9, 'systemExpected must equal currentStock, not the ledger sum');
    assert.equal(entry.ingredientUnit, 'litre');
  });

  it('re-syncs a stale DRAFT entry to the current currentStock on reload', async () => {
    const rid = new mongoose.Types.ObjectId();
    const ing = await Ingredient.create({
      restaurantId: rid, name: 'Oat Milk', unit: 'litre', currentStock: 5, isActive: true,
    });
    const DailyStock = mongoose.model('DailyStock');
    // A draft register created earlier with a stale systemExpected (99).
    await DailyStock.create({
      restaurantId: rid, date: new Date('2026-07-02T00:00:00.000Z'), status: 'draft',
      entries: [{ ingredientId: ing._id, openingStock: 99, systemExpected: 99 }],
    });

    const req = {
      params: { restaurantId: String(rid), date: '2026-07-02' },
      user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), role: 'owner' },
    };
    const res = mockRes();
    await getDailyStock(req, res, (e) => { if (e) throw e; });

    const entry = res.body.entries.find((e) => e.ingredientName === 'Oat Milk');
    assert.equal(entry.systemExpected, 5, 'draft systemExpected must re-sync to live currentStock');
  });
});
