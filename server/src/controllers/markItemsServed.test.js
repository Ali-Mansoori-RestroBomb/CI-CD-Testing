import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('order item served field', () => {
  let mongoServer, Order;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../models/Order.js')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Order.deleteMany({}); });

  test('item.served defaults to false', async () => {
    const o = await Order.create({ restaurantId: new mongoose.Types.ObjectId(), orderNumber: 'O1', orderType: 'counter', items: [{ name: 'Tea', quantity: 1, price: 50 }], subtotal: 50, total: 50 });
    assert.equal(o.items[0].served, false);
    assert.equal(o.items[0].servedAt, undefined);
  });
});
