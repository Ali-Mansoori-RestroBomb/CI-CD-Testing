import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('PnlAdjustment model', () => {
  let mongoServer; let PnlAdjustment;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    PnlAdjustment = (await import('./PnlAdjustment.js')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  test('rejects amount below 0.01', async () => {
    const doc = new PnlAdjustment({ restaurantId: new mongoose.Types.ObjectId(), occurredAt: new Date(), label: 'X', amount: 0, pnlGroup: 'operating' });
    await assert.rejects(() => doc.validate());
  });
  test('rejects invalid pnlGroup', async () => {
    const doc = new PnlAdjustment({ restaurantId: new mongoose.Types.ObjectId(), occurredAt: new Date(), label: 'X', amount: 5, pnlGroup: 'bogus' });
    await assert.rejects(() => doc.validate());
  });
  test('accepts a valid depreciation adjustment', async () => {
    const doc = new PnlAdjustment({ restaurantId: new mongoose.Types.ObjectId(), occurredAt: new Date(), label: 'Depreciation', amount: 15000, pnlGroup: 'operating' });
    await doc.validate();
    assert.equal(doc.amount, 15000);
  });
});
