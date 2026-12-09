/**
 * POST /restaurants/:rid/orders/:orderId/round — Flash POS "continue order".
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('addOrderRound', () => {
  let mongoServer, app, Restaurant, MenuItem, Order, restaurant, menuItem;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    const { addOrderRound } = await import('./order.controller.js');
    await Order.init();

    app = express();
    app.use(express.json());
    app.post(
      '/test/:restaurantId/orders/:orderId/round',
      (req, _res, next) => {
        req.user = { id: 'test-owner', role: 'owner', restaurantId: req.params.restaurantId };
        req.app.set('io', null);
        next();
      },
      addOrderRound
    );
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), MenuItem.deleteMany({}), Order.deleteMany({})]);
    restaurant = await Restaurant.create({
      name: 'Flash Cafe',
      slug: 'flash-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      owner: {
        name: 'Owner',
        email: 'owner-' + Math.random().toString(36).slice(2) + '@x.com',
        phone: '0000000000',
        passwordHash: 'h',
      },
      plan: { tier: 'starter', isActive: true },
      settings: { gstRatePercent: 0, timezone: 'Asia/Kolkata', fastOrderMode: 'takeaway' },
    });
    menuItem = await MenuItem.create({
      restaurantId: restaurant._id,
      name: 'Chai',
      price: 20,
      isAvailable: true,
      category: 'Beverages',
    });
  });

  const openToken = (over = {}) => Order.create({
    restaurantId: restaurant._id,
    orderType: 'counter',
    tableType: 'counter',
    isTakeaway: true,
    items: [{ menuItemId: menuItem._id, name: 'Chai', price: 20, quantity: 1 }],
    subtotal: 20,
    total: 20,
    status: 'received',
    ...over,
  });

  test('adds a round and returns the grown order', async () => {
    const { default: supertest } = await import('supertest');
    const order = await openToken();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/${order._id}/round`)
      .send({ items: [{ menuItemId: menuItem._id, quantity: 1 }] });

    assert.equal(res.status, 200);
    assert.equal(res.body.order.items.length, 2);
    assert.equal(res.body.order.total, 40);
    assert.equal(res.body.order.roundSeq, 2);
    assert.equal(res.body.order.tokenNumber, order.tokenNumber, 'same token');
  });

  test('409s on a settled token', async () => {
    const { default: supertest } = await import('supertest');
    const order = await openToken({ payment: { status: 'paid' } });

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/${order._id}/round`)
      .send({ items: [{ menuItemId: menuItem._id, quantity: 1 }] });

    assert.equal(res.status, 409);
  });

  test('404s on an unknown order', async () => {
    const { default: supertest } = await import('supertest');

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/${new mongoose.Types.ObjectId()}/round`)
      .send({ items: [{ menuItemId: menuItem._id, quantity: 1 }] });

    assert.equal(res.status, 404);
  });

  test('400s on an empty round', async () => {
    const { default: supertest } = await import('supertest');
    const order = await openToken();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/${order._id}/round`)
      .send({ items: [] });

    assert.equal(res.status, 400);
  });

  test('persists the round to the database', async () => {
    const { default: supertest } = await import('supertest');
    const order = await openToken();

    await supertest(app)
      .post(`/test/${restaurant._id}/orders/${order._id}/round`)
      .send({ items: [{ menuItemId: menuItem._id, quantity: 3 }] });

    const fresh = await Order.findById(order._id).lean();
    assert.equal(fresh.items.length, 2);
    assert.equal(fresh.items[1].roundSeq, 2);
    assert.equal(fresh.total, 80);
  });
});
