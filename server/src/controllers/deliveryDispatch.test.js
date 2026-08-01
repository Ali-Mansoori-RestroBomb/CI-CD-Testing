import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('delivery dispatch', () => {
  let mongod, Restaurant, Order, Rider, OrderAudit;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    Rider = (await import('../models/Rider.js')).default;
    OrderAudit = (await import('../models/OrderAudit.js')).default;
    await Order.init();
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({});
  });

  test('delivery block persists the new dispatch fields', async () => {
    const r = await Restaurant.create({
      name: 'C', slug: 'c-' + Date.now() + Math.random().toString(36).slice(2, 5),
      owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      settings: { gstRatePercent: 0, printerType: 'none', deliveryEnabled: true },
    });
    const rider = await Rider.create({ restaurantId: r._id, name: 'Ravi', phone: '9000000000', isActive: true });
    const now = new Date();
    const o = await Order.create({
      restaurantId: r._id, orderType: 'delivery', tableType: 'counter', status: 'ready',
      orderNumber: 'ORD-1', items: [{ name: 'Chai', price: 50, quantity: 1 }],
      subtotal: 50, total: 50, charges: [],
      delivery: {
        address: 'x', pinCode: '400001',
        riderId: rider._id, riderName: 'Ravi', assignedAt: now, assignedBy: new mongoose.Types.ObjectId(),
        dispatchedAt: now, dispatchedBy: 'rider', dispatchedByUser: rider._id, dispatchedEarly: true,
        riderHistory: [{ riderId: rider._id, riderName: 'Ravi', assignedAt: now }],
      },
    });
    const saved = await Order.findById(o._id).lean();
    assert.equal(saved.delivery.dispatchedBy, 'rider');
    assert.equal(saved.delivery.dispatchedEarly, true);
    assert.ok(saved.delivery.assignedAt instanceof Date);
    assert.ok(saved.delivery.dispatchedAt instanceof Date);
    assert.equal(saved.delivery.riderHistory.length, 1);
    assert.equal(saved.delivery.riderHistory[0].riderName, 'Ravi');
  });

  async function seedR() {
    return Restaurant.create({
      name: 'C', slug: 'c-' + Date.now() + Math.random().toString(36).slice(2, 5),
      owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      settings: { gstRatePercent: 0, printerType: 'none', deliveryEnabled: true },
    });
  }
  async function seedOrder(r, { status = 'ready', rider = null, num = 'ORD-1' } = {}) {
    return Order.create({
      restaurantId: r._id, orderType: 'delivery', tableType: 'counter', status,
      orderNumber: num, items: [{ name: 'Chai', price: 50, quantity: 1 }],
      subtotal: 50, total: 50, charges: [],
      delivery: {
        address: 'x', pinCode: '400001',
        ...(rider ? { riderId: rider._id, riderName: rider.name, assignedAt: new Date() } : {}),
      },
    });
  }
  async function seedRider(r, name = 'Ravi') {
    return Rider.create({ restaurantId: r._id, name, phone: '9000000000', isActive: true });
  }

  test('audit accepts the new dispatch actions', async () => {
    const rid = new mongoose.Types.ObjectId();
    await OrderAudit.create({
      restaurantId: rid, orderId: new mongoose.Types.ObjectId(), orderNumber: 'ORD-1',
      action: 'dispatch', changes: [], note: '',
    });
    await OrderAudit.create({
      restaurantId: rid, orderId: new mongoose.Types.ObjectId(), orderNumber: 'ORD-2',
      action: 'unassign_rider', changes: [], note: '',
    });
    assert.equal(await OrderAudit.countDocuments({ restaurantId: rid }), 2);
  });

  test('dispatch flips status, stamps times, mirrors pickedUpAt', async () => {
    const { dispatchDeliveryOrder } = await import('../services/deliveryDispatch.service.js');
    const r = await seedR();
    const rider = await seedRider(r);
    const o = await seedOrder(r, { status: 'ready', rider });

    const res = await dispatchDeliveryOrder(o, { by: 'staff', userId: new mongoose.Types.ObjectId() });
    assert.equal(res.ok, true);

    const saved = await Order.findById(o._id).lean();
    assert.equal(saved.status, 'out_for_delivery');
    assert.equal(saved.delivery.dispatchedBy, 'staff');
    assert.equal(saved.delivery.dispatchedEarly, false);
    assert.ok(saved.delivery.dispatchedAt);
    assert.equal(
      new Date(saved.delivery.pickedUpAt).getTime(),
      new Date(saved.delivery.dispatchedAt).getTime(),
      'pickedUpAt must mirror dispatchedAt',
    );
  });

  test('dispatch is refused without a rider', async () => {
    const { dispatchDeliveryOrder } = await import('../services/deliveryDispatch.service.js');
    const r = await seedR();
    const o = await seedOrder(r, { status: 'ready' });
    const res = await dispatchDeliveryOrder(o, { by: 'staff' });
    assert.equal(res.ok, false);
    assert.equal(res.status, 409);
    assert.match(res.error, /rider/i);
    assert.equal((await Order.findById(o._id).lean()).status, 'ready');
  });

  test('staff cannot dispatch from preparing without force, and can with it', async () => {
    const { dispatchDeliveryOrder } = await import('../services/deliveryDispatch.service.js');
    const r = await seedR();
    const rider = await seedRider(r);

    const o1 = await seedOrder(r, { status: 'preparing', rider, num: 'ORD-2' });
    const blocked = await dispatchDeliveryOrder(o1, { by: 'staff' });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.code, 'not_ready');
    assert.equal((await Order.findById(o1._id).lean()).status, 'preparing');

    const o2 = await seedOrder(r, { status: 'preparing', rider, num: 'ORD-3' });
    const forced = await dispatchDeliveryOrder(o2, { by: 'staff', force: true });
    assert.equal(forced.ok, true);
    const saved = await Order.findById(o2._id).lean();
    assert.equal(saved.status, 'out_for_delivery');
    assert.equal(saved.delivery.dispatchedEarly, true);
  });

  test('a rider may never dispatch before ready, force or not', async () => {
    const { dispatchDeliveryOrder } = await import('../services/deliveryDispatch.service.js');
    const r = await seedR();
    const rider = await seedRider(r);
    const o = await seedOrder(r, { status: 'preparing', rider });
    const res = await dispatchDeliveryOrder(o, { by: 'rider', userId: rider._id, force: true });
    assert.equal(res.ok, false);
    assert.equal(res.code, 'not_ready');
    assert.equal((await Order.findById(o._id).lean()).status, 'preparing');
  });

  test('second dispatch is a no-op, not a re-stamp', async () => {
    const { dispatchDeliveryOrder } = await import('../services/deliveryDispatch.service.js');
    const r = await seedR();
    const rider = await seedRider(r);
    const o = await seedOrder(r, { status: 'ready', rider });
    await dispatchDeliveryOrder(o, { by: 'staff' });
    const firstAt = (await Order.findById(o._id).lean()).delivery.dispatchedAt;

    const again = await dispatchDeliveryOrder(await Order.findById(o._id), { by: 'rider', userId: rider._id });
    assert.equal(again.ok, false);
    assert.equal(again.status, 409);
    assert.equal(
      new Date((await Order.findById(o._id).lean()).delivery.dispatchedAt).getTime(),
      new Date(firstAt).getTime(),
      'dispatchedAt must not move on a repeat dispatch',
    );
  });

  test('a delivered order cannot be dispatched again', async () => {
    const { dispatchDeliveryOrder } = await import('../services/deliveryDispatch.service.js');
    const r = await seedR();
    const rider = await seedRider(r);
    const o = await seedOrder(r, { status: 'delivered', rider });
    const res = await dispatchDeliveryOrder(o, { by: 'staff' });
    assert.equal(res.ok, false);
    assert.equal(res.status, 409);
  });

  test('non-delivery orders are rejected', async () => {
    const { dispatchDeliveryOrder } = await import('../services/deliveryDispatch.service.js');
    const r = await seedR();
    const o = await Order.create({
      restaurantId: r._id, orderType: 'counter', tableType: 'counter', status: 'ready',
      orderNumber: 'ORD-9', items: [{ name: 'Chai', price: 50, quantity: 1 }],
      subtotal: 50, total: 50, charges: [],
    });
    const res = await dispatchDeliveryOrder(o, { by: 'staff' });
    assert.equal(res.ok, false);
    assert.equal(res.status, 400);
  });
});
