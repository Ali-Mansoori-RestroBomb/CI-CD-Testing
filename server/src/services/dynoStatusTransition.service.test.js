import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('dynoStatusTransition service', () => {
  let mongoServer, Order, setDynoTargetStatus;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../models/Order.js')).default;
    setDynoTargetStatus = (await import('./dynoStatusTransition.service.js')).setDynoTargetStatus;
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Order.deleteMany({}); });

  test('setDynoTargetStatus(orderId, 1) sets dynoStatusCode=1 + timestamp', async () => {
    const o = await Order.create({
      restaurantId: new mongoose.Types.ObjectId(), source: 'swiggy',
      customerName: 't', items: [], subtotal: 0, total: 0,
      orderType: 'delivery', status: 'pending_approval',
      externalOrderId: 'X', externalVendor: 'swiggy', externalRawPayload: {},
    });
    const result = await setDynoTargetStatus(o._id, 1);
    assert.equal(result.ok, true);
    const reloaded = await Order.findById(o._id);
    assert.equal(reloaded.dynoStatusCode, 1);
    assert.ok(reloaded.dynoStatusUpdatedAt instanceof Date);
  });

  test('setDynoTargetStatus rejects invalid codes', async () => {
    const o = await Order.create({
      restaurantId: new mongoose.Types.ObjectId(), source: 'swiggy',
      customerName: 't', items: [], subtotal: 0, total: 0,
      orderType: 'delivery', status: 'pending_approval',
      externalOrderId: 'X', externalVendor: 'swiggy', externalRawPayload: {},
    });
    const result = await setDynoTargetStatus(o._id, 99);
    assert.equal(result.ok, false);
    assert.match(result.reason, /invalid/i);
  });

  test('setDynoTargetStatus on non-existent order returns ok:false', async () => {
    const result = await setDynoTargetStatus(new mongoose.Types.ObjectId(), 1);
    assert.equal(result.ok, false);
  });
});
