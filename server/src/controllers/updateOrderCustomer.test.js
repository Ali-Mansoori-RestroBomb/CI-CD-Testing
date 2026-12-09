/**
 * PATCH /restaurants/:rid/orders/:orderId/customer — label an open Flash POS
 * token ("blue shirt", a name) between punch and settle.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('updateOrderCustomer', () => {
  let mongoServer, app, Restaurant, MenuItem, Order, restaurant, menuItem;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    const { updateOrderCustomer } = await import('./order.controller.js');
    await Order.init();

    app = express();
    app.use(express.json());
    app.patch(
      '/test/:restaurantId/orders/:orderId/customer',
      (req, _res, next) => {
        req.user = { id: 'test-owner', role: 'owner', restaurantId: req.params.restaurantId };
        next();
      },
      updateOrderCustomer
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
      settings: { gstRatePercent: 0, timezone: 'Asia/Kolkata' },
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
    items: [{ menuItemId: menuItem._id, name: 'Chai', price: 20, quantity: 1 }],
    subtotal: 20,
    total: 20,
    status: 'received',
    ...over,
  });

  test('sets the label on an unpaid token', async () => {
    const { default: supertest } = await import('supertest');
    const order = await openToken();

    const res = await supertest(app)
      .patch(`/test/${restaurant._id}/orders/${order._id}/customer`)
      .send({ customerName: 'Blue shirt' });

    assert.equal(res.status, 200);
    assert.equal(res.body.order.customerName, 'Blue shirt');

    const fresh = await Order.findById(order._id).lean();
    assert.equal(fresh.customerName, 'Blue shirt');
  });

  test('stores a phone alongside the label', async () => {
    const { default: supertest } = await import('supertest');
    const order = await openToken();

    const res = await supertest(app)
      .patch(`/test/${restaurant._id}/orders/${order._id}/customer`)
      .send({ customerName: 'Sahil', customerPhone: '9876543210' });

    assert.equal(res.status, 200);
    assert.equal(res.body.order.customerPhone, '9876543210');
  });

  test('an empty label clears it', async () => {
    const { default: supertest } = await import('supertest');
    const order = await openToken({ customerName: 'Old' });

    const res = await supertest(app)
      .patch(`/test/${restaurant._id}/orders/${order._id}/customer`)
      .send({ customerName: '' });

    assert.equal(res.status, 200);
    assert.equal(res.body.order.customerName, undefined);
  });

  test('409s once the token is settled', async () => {
    const { default: supertest } = await import('supertest');
    const order = await openToken({ payment: { status: 'paid' } });

    const res = await supertest(app)
      .patch(`/test/${restaurant._id}/orders/${order._id}/customer`)
      .send({ customerName: 'Too late' });

    assert.equal(res.status, 409);
  });

  test('404s on an unknown order', async () => {
    const { default: supertest } = await import('supertest');

    const res = await supertest(app)
      .patch(`/test/${restaurant._id}/orders/${new mongoose.Types.ObjectId()}/customer`)
      .send({ customerName: 'Nobody' });

    assert.equal(res.status, 404);
  });
});
