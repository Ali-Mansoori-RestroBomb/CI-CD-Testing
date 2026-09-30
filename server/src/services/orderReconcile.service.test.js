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

  // Hotfix: every line carries billAdjustment { voided: false } by default, and
  // spreading that Mongoose nested object copied an unset `refund` along with it
  // — save() then failed "Cast to Object failed for value undefined at path
  // billAdjustment.refund" whenever the edit screen removed a line (live report,
  // 2026-09-30).
  test('removing one line while keeping and adding others saves cleanly', async () => {
    const order = await Order.create({
      restaurantId: restaurant._id, orderType: 'counter', tableType: 'counter', status: 'served',
      orderNumber: 'ORD-0002',
      items: [
        { menuItemId: chai._id, name: 'Chai', price: 50, quantity: 1 },
        { menuItemId: samosa._id, name: 'Samosa', price: 20, quantity: 1 },
      ],
      subtotal: 70, total: 70, charges: [],
    });
    const fresh = await Order.findById(order._id);
    const res = await svc.reconcileOrder(fresh, restaurant, {
      items: [
        { _id: order.items[0]._id.toString(), menuItemId: chai._id.toString(), quantity: 1 },
        { menuItemId: samosa._id.toString(), quantity: 2 },
      ],
    });
    await res.order.save();
    const saved = await Order.findById(order._id).lean();
    const removed = saved.items.find((i) => String(i._id) === String(order.items[1]._id));
    assert.equal(removed.billAdjustment.voided, true);
    assert.equal(removed.billAdjustment.reasonNote, 'reconcile_remove');
    assert.equal(removed.billAdjustment.originalQty, 1);
    assert.equal(removed.billAdjustment.refund, undefined, 'a reconcile removal is not a refund');
    assert.equal(saved.total, 90, '50 + 2x20, removed line excluded');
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

  describe('payment method change', () => {
    async function seedSettled(extra = {}) {
      return Order.create({
        restaurantId: restaurant._id, orderType: 'counter', tableType: 'counter', status: 'served',
        orderNumber: 'ORD-0002',
        items: [{ menuItemId: chai._id, name: 'Chai', price: 50, quantity: 2 }],
        subtotal: 100, total: 100, charges: [],
        paymentMethod: 'cash',
        payment: { status: 'paid', amount: 100, method: 'cash' },
        ...extra,
      });
    }

    const keepItems = (order) => [{ _id: order.items[0]._id.toString(), menuItemId: chai._id.toString(), quantity: 2 }];

    test('cash → upi updates paymentMethod + payment.method and audits it', async () => {
      const order = await seedSettled();
      const res = await svc.reconcileOrder(order, restaurant, { items: keepItems(order), paymentMethod: 'upi' });
      await res.order.save();
      const saved = await Order.findById(order._id).lean();
      assert.equal(saved.paymentMethod, 'upi');
      assert.equal(saved.payment.method, 'upi');
      assert.ok(res.changes.some((c) => c.field === 'payment' && c.from === 'cash' && c.to === 'upi'));
    });

    test('same method is a no-op (no audit row)', async () => {
      const order = await seedSettled();
      const res = await svc.reconcileOrder(order, restaurant, { items: keepItems(order), paymentMethod: 'cash' });
      assert.ok(!res.changes.some((c) => c.field === 'payment'));
    });

    test('invalid method throws 400', async () => {
      const order = await seedSettled();
      await assert.rejects(
        () => svc.reconcileOrder(order, restaurant, { items: keepItems(order), paymentMethod: 'bitcoin' }),
        (e) => e.status === 400
      );
    });

    test('order with no recorded payment throws 409', async () => {
      const order = await seedOrder();
      await assert.rejects(
        () => svc.reconcileOrder(order, restaurant, { items: keepItems(order), paymentMethod: 'upi' }),
        (e) => e.status === 409
      );
    });

    test('single-line split (how settle records one tender) still allows the change', async () => {
      const order = await seedSettled({ payment: { status: 'paid', amount: 100, method: 'upi', split: [{ method: 'upi', amount: 100 }] }, paymentMethod: 'upi' });
      const res = await svc.reconcileOrder(order, restaurant, { items: keepItems(order), paymentMethod: 'cash' });
      await res.order.save();
      const saved = await Order.findById(order._id).lean();
      assert.equal(saved.paymentMethod, 'cash');
      assert.equal(saved.payment.method, 'cash');
      assert.equal(saved.payment.split[0].method, 'cash', 'the split line follows the new tender');
    });

    test('split-tender order throws 409', async () => {
      const order = await seedSettled({ payment: { status: 'paid', amount: 100, method: 'cash', split: [{ method: 'cash', amount: 60 }, { method: 'upi', amount: 40 }] } });
      await assert.rejects(
        () => svc.reconcileOrder(order, restaurant, { items: keepItems(order), paymentMethod: 'upi' }),
        (e) => e.status === 409
      );
    });

    test('gateway-paid order throws 409', async () => {
      const order = await seedSettled({ payment: { status: 'paid', amount: 100, method: 'razorpay', gatewayPaymentId: 'pay_x' } });
      await assert.rejects(
        () => svc.reconcileOrder(order, restaurant, { items: keepItems(order), paymentMethod: 'cash' }),
        (e) => e.status === 409
      );
    });
  });
});
