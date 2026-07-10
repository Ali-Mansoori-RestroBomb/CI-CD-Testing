import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('orderReconcile.service', () => {
  let mongod, Restaurant, MenuItem, Order, Ingredient, svc;
  let restaurant, chai, samosa;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    svc = await import('./orderReconcile.service.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), MenuItem.deleteMany({}), Order.deleteMany({})]);
    restaurant = await Restaurant.create({
      name: 'Recon Cafe', slug: 'recon-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true }, settings: { gstRatePercent: 0 },
    });
    chai = await MenuItem.create({ restaurantId: restaurant._id, name: 'Chai', price: 50, category: 'Bev', isAvailable: true });
    samosa = await MenuItem.create({ restaurantId: restaurant._id, name: 'Samosa', price: 20, category: 'Snack', isAvailable: true });
  });

  async function seedOrder({ paid = false } = {}) {
    return Order.create({
      restaurantId: restaurant._id, orderType: 'counter', tableType: 'counter', status: 'served',
      orderNumber: 'ORD-0001',
      items: [{ menuItemId: chai._id, name: 'Chai', price: 50, quantity: 2 }],
      subtotal: 100, total: 100, charges: [],
      ...(paid ? { payment: { status: 'paid', amount: 100, method: 'cash' } } : {}),
    });
  }

  test('add item: subtotal/total up, addedItems returned, changes recorded', async () => {
    const order = await seedOrder();
    const res = await svc.reconcileOrder(order, restaurant, {
      items: [
        { _id: order.items[0]._id.toString(), menuItemId: chai._id.toString(), quantity: 2 },
        { menuItemId: samosa._id.toString(), quantity: 3 },
      ],
    });
    await res.order.save();
    const saved = await Order.findById(order._id).lean();
    assert.equal(saved.total, 160, '100 + 3×20');
    assert.ok(saved.items.some((i) => i.name === 'Samosa' && i.quantity === 3));
    assert.equal(res.addedItems.length, 1);
    assert.ok(res.changes.some((c) => c.field === 'total' && c.to === 160));
  });

  test('reduce qty: total down (soft state), remove voids the line', async () => {
    const order = await seedOrder();
    // change chai qty 2 -> 1
    const r1 = await svc.reconcileOrder(order, restaurant, {
      items: [{ _id: order.items[0]._id.toString(), menuItemId: chai._id.toString(), quantity: 1 }],
    });
    await r1.order.save();
    let saved = await Order.findById(order._id).lean();
    assert.equal(saved.total, 50, '1×50');

    // remove chai entirely (omit it) -> voided line, total 0
    const order2 = await Order.findById(order._id);
    const r2 = await svc.reconcileOrder(order2, restaurant, { items: [] });
    await r2.order.save();
    saved = await Order.findById(order._id).lean();
    assert.equal(saved.total, 0);
    assert.equal(saved.items[0].billAdjustment?.voided, true);
  });

  test('manual discount recomputes total', async () => {
    const order = await seedOrder();
    const res = await svc.reconcileOrder(order, restaurant, {
      items: [{ _id: order.items[0]._id.toString(), menuItemId: chai._id.toString(), quantity: 2 }],
      manualDiscount: { amount: 30, reason: 'complimentary' },
    });
    await res.order.save();
    const saved = await Order.findById(order._id).lean();
    assert.equal(saved.total, 70, '100 - 30');
  });

  test('paid order: raising total returns a positive delta, payment stays paid', async () => {
    const order = await seedOrder({ paid: true });
    const res = await svc.reconcileOrder(order, restaurant, {
      items: [
        { _id: order.items[0]._id.toString(), menuItemId: chai._id.toString(), quantity: 2 },
        { menuItemId: samosa._id.toString(), quantity: 1 },
      ],
    });
    await res.order.save();
    assert.equal(res.delta, 20, 'newTotal 120 - paid 100');
    const saved = await Order.findById(order._id).lean();
    assert.equal(saved.payment.status, 'paid', 'payment status unchanged');
  });

  test('cancelled order throws 409', async () => {
    const order = await seedOrder();
    order.status = 'cancelled'; await order.save();
    await assert.rejects(() => svc.reconcileOrder(order, restaurant, { items: [] }), (e) => e.status === 409);
  });
});
