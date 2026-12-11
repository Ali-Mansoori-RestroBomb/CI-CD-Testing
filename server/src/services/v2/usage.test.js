import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, StockLog, usage;
const RID = new mongoose.Types.ObjectId();
const NOW = new Date('2026-09-24T12:00:00Z');
const daysAgo = (n) => new Date(NOW.getTime() - n * 86400000);

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'usageTest' });
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  usage = await import('./usage.js');
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await StockLog.deleteMany({}); });

// Rows are inserted directly because only the aggregation is under test.
// Ledger invariants are covered by stockLedger.service.test.js.
const row = (ingredientId, type, quantity, createdAt) =>
  StockLog.collection.insertOne({ restaurantId: RID, ingredientId, type, quantity, createdAt, updatedAt: createdAt });

describe('averageDailyConsumption', () => {
  it('(a) sums consumption magnitude over 30 days and divides by 30', async () => {
    const milk = new mongoose.Types.ObjectId();
    await row(milk, 'consumption', -30, daysAgo(1));
    await row(milk, 'consumption', -30, daysAgo(29));
    const m = await usage.averageDailyConsumption(RID, { now: NOW });
    assert.equal(m.get(String(milk)), 2);
  });

  it('(b) ignores purchase, waste, adjustment and rows older than the window', async () => {
    const rice = new mongoose.Types.ObjectId();
    await row(rice, 'purchase', 100, daysAgo(1));
    await row(rice, 'waste', -5, daysAgo(1));
    await row(rice, 'adjustment', -7, daysAgo(1));
    await row(rice, 'consumption', -90, daysAgo(31));
    const m = await usage.averageDailyConsumption(RID, { now: NOW });
    assert.equal(m.has(String(rice)), false);
  });

  it('(c) a reconcile that gives stock back nets against the sale', async () => {
    const paneer = new mongoose.Types.ObjectId();
    await row(paneer, 'consumption', -3, daysAgo(2));
    await row(paneer, 'consumption', 1.5, daysAgo(2)); // an edit removed half the line
    const m = await usage.consumedOverWindow(RID, { now: NOW });
    assert.equal(m.get(String(paneer)), 1.5);
  });

  it('(d) never returns a negative figure', async () => {
    const odd = new mongoose.Types.ObjectId();
    await row(odd, 'consumption', 2, daysAgo(1)); // net positive: only a give-back in the window
    const m = await usage.averageDailyConsumption(RID, { now: NOW });
    assert.equal(m.get(String(odd)), 0);
  });
});
