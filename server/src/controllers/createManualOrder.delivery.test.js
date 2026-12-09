import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('createManualOrder delivery mode', () => {
  let mongoServer, app, Restaurant, Table, MenuItem, Order, TableSession;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    const { createManualOrder } = await import('./order.controller.js');
    await Order.init();
    app = express();
    app.use(express.json());
    app.post(
      '/test/:restaurantId/orders/manual',
      (req, _res, next) => {
        req.user = { id: 'test-owner', role: 'owner', restaurantId: req.params.restaurantId };
        req.app.set('io', null);
        next();
      },
      createManualOrder
    );
  });

  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}), Table.deleteMany({}),
      MenuItem.deleteMany({}), Order.deleteMany({}), TableSession.deleteMany({}),
    ]);
  });

  async function seed({ tier = 'growth', deliveryEnabled = true, segment = 'cafe' } = {}) {
    const restaurant = await Restaurant.create({
      name: 'Delivery Test Cafe',
      slug: 'deliv-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      segment,
      owner: { name: 'Owner', email: 'o-' + Math.random().toString(36).slice(2) + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier, isActive: true },
      settings: { gstRatePercent: 0, timezone: 'Asia/Kolkata', deliveryEnabled, deliveryCharge: 30 },
    });
    const menuItem = await MenuItem.create({
      restaurantId: restaurant._id, name: 'Chai', price: 50, isAvailable: true, category: 'Beverages',
    });
    return { restaurant, menuItem };
  }

  const validDelivery = { address: '12 Main St', landmark: 'near park', pinCode: '400001', phone: '9876543210' };

  test('creates a delivery order: orderType/delivery block/no session, staff fee added to total', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed();
    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({ orderType: 'delivery', items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }], delivery: validDelivery, deliveryCharge: 40 });

    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    const o = await Order.findById(res.body._id).lean();
    assert.equal(o.orderType, 'delivery');
    assert.equal(o.source, 'direct');
    assert.equal(o.deliveryCharge, 40, 'staff-confirmed fee trusted');
    assert.equal(o.total, 90, 'subtotal 50 + deliveryCharge 40');
    assert.equal(o.delivery.address, '12 Main St');
    assert.equal(o.delivery.pinCode, '400001');
    assert.equal(o.delivery.riderId, undefined, 'no rider assigned at punch');
    const sessions = await TableSession.countDocuments({ restaurantId: restaurant._id });
    assert.equal(sessions, 0, 'delivery order must not create a TableSession');
  });

  test('missing deliveryCharge falls back to computed deliverability fee', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed();
    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({ orderType: 'delivery', items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }], delivery: validDelivery });
    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    const o = await Order.findById(res.body._id).lean();
    // No location set on restaurant → validateDeliverability Phase-1 fallback returns settings.deliveryCharge (30).
    assert.equal(o.deliveryCharge, 30, 'computed fallback fee = settings.deliveryCharge');
    assert.equal(o.total, 80, 'subtotal 50 + computed 30');
  });

  test('BUG-025: a negative, non-numeric or absurd typed fee is refused, not silently replaced', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed();
    const base = { orderType: 'delivery', items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }], delivery: validDelivery };
    for (const deliveryCharge of [-20, 'abc', 5001]) {
      const res = await supertest(app).post(`/test/${restaurant._id}/orders/manual`).send({ ...base, deliveryCharge });
      assert.equal(res.status, 400, `fee ${deliveryCharge}: expected 400, got ${res.status}`);
      assert.match(res.body.error, /Delivery fee/);
    }
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 0, 'no order written for a refused fee');
    const zero = await supertest(app).post(`/test/${restaurant._id}/orders/manual`).send({ ...base, deliveryCharge: 0 });
    assert.equal(zero.status, 201, 'a typed 0 is a real fee (free delivery)');
    assert.equal((await Order.findById(zero.body._id).lean()).deliveryCharge, 0);
  });

  test('403 when plan lacks the delivery feature', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed({ tier: 'starter' });
    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({ orderType: 'delivery', items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }], delivery: validDelivery, deliveryCharge: 40 });
    assert.equal(res.status, 403, `expected 403, got ${res.status}: ${JSON.stringify(res.body)}`);
  });

  test('403 when delivery is not enabled and segment is not cloud_kitchen', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed({ deliveryEnabled: false, segment: 'cafe' });
    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({ orderType: 'delivery', items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }], delivery: validDelivery, deliveryCharge: 40 });
    assert.equal(res.status, 403, `expected 403, got ${res.status}: ${JSON.stringify(res.body)}`);
  });

  test('400 on missing address / bad pincode', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed();
    const base = { orderType: 'delivery', items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }], deliveryCharge: 40 };
    const noAddr = await supertest(app).post(`/test/${restaurant._id}/orders/manual`).send({ ...base, delivery: { ...validDelivery, address: '' } });
    assert.equal(noAddr.status, 400, `address: expected 400, got ${noAddr.status}`);
    const badPin = await supertest(app).post(`/test/${restaurant._id}/orders/manual`).send({ ...base, delivery: { ...validDelivery, pinCode: '12' } });
    assert.equal(badPin.status, 400, `pincode: expected 400, got ${badPin.status}`);
  });

  test('regression: counter order still works (no delivery block)', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed();
    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({ orderType: 'counter', items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }] });
    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    const o = await Order.findById(res.body._id).lean();
    assert.equal(o.orderType, 'counter');
    assert.equal(o.deliveryCharge, 0);
  });
});
