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

describe('markItemsServed', () => {
  let mongoServer, Order, markItemsServed;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../models/Order.js')).default;
    ({ markItemsServed } = await import('./order.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Order.deleteMany({}); });

  function res() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }
  const reqFor = (rid, entries) => ({ params: { restaurantId: rid.toString() }, user: { restaurantId: rid.toString() }, body: { entries }, app: { get: () => null } });

  test('serving one of two items does NOT complete the order', async () => {
    const rid = new mongoose.Types.ObjectId();
    const o = await Order.create({ restaurantId: rid, orderNumber: 'O1', orderType: 'counter', status: 'ready', items: [{ name: 'A', quantity: 1, price: 10 }, { name: 'B', quantity: 1, price: 10 }], subtotal: 20, total: 20 });
    const r = res();
    await markItemsServed(reqFor(rid, [{ orderId: o._id.toString(), itemIndex: 0 }]), r, (e) => { if (e) throw e; });
    const fresh = await Order.findById(o._id).lean();
    assert.equal(fresh.items[0].served, true);
    assert.equal(fresh.items[1].served, false);
    assert.equal(fresh.status, 'ready'); // not all served → unchanged
    assert.equal(r.body.servedOrderIds.length, 0);
  });

  test('serving the last item completes the order (status served)', async () => {
    const rid = new mongoose.Types.ObjectId();
    const o = await Order.create({ restaurantId: rid, orderNumber: 'O2', orderType: 'counter', status: 'ready', items: [{ name: 'A', quantity: 1, price: 10 }], subtotal: 10, total: 10 });
    const r = res();
    await markItemsServed(reqFor(rid, [{ orderId: o._id.toString(), itemIndex: 0 }]), r, (e) => { if (e) throw e; });
    const fresh = await Order.findById(o._id).lean();
    assert.equal(fresh.status, 'served');
    assert.ok(fresh.servedAt);
    assert.equal(r.body.servedOrderIds.length, 1);
  });

  test('voided items are ignored by the all-served check', async () => {
    const rid = new mongoose.Types.ObjectId();
    const o = await Order.create({ restaurantId: rid, orderNumber: 'O3', orderType: 'counter', status: 'ready', items: [{ name: 'A', quantity: 1, price: 10 }, { name: 'B', quantity: 1, price: 10, billAdjustment: { voided: true } }], subtotal: 10, total: 10 });
    const r = res();
    await markItemsServed(reqFor(rid, [{ orderId: o._id.toString(), itemIndex: 0 }]), r, (e) => { if (e) throw e; });
    const fresh = await Order.findById(o._id).lean();
    assert.equal(fresh.status, 'served'); // only live item A served → complete
  });

  test('rejects empty entries with 400', async () => {
    const r = res();
    await markItemsServed(reqFor(new mongoose.Types.ObjectId(), []), r, () => {});
    assert.equal(r.code, 400);
  });
});
