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
});
