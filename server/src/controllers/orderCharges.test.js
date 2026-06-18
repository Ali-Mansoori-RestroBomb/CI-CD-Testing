import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('Order charges schema', () => {
  let mongoServer, Order;
  before(async () => { mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } }); await mongoose.connect(mongoServer.getUri()); Order = (await import('../models/Order.js')).default; });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  test('charges default [] and roundOff default 0', async () => {
    const o = await Order.create({ restaurantId: new mongoose.Types.ObjectId(), orderType: 'counter', orderNumber: 'O1', items: [{ name: 'T', quantity: 1, price: 100 }], subtotal: 100, total: 100 });
    assert.deepEqual(o.charges, []);
    assert.equal(o.roundOff, 0);
  });
  test('persists a charge entry', async () => {
    const o = await Order.create({ restaurantId: new mongoose.Types.ObjectId(), orderType: 'counter', orderNumber: 'O2', items: [{ name: 'T', quantity: 1, price: 100 }], subtotal: 100, total: 110, charges: [{ name: 'Container', amount: 10, source: 'preset' }], roundOff: 0 });
    assert.equal(o.charges[0].name, 'Container');
    assert.equal(o.charges[0].source, 'preset');
  });
});
