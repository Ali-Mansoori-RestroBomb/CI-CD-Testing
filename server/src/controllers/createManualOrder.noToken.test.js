import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('createManualOrder no-token in spot-map flow', () => {
  let mongoServer, app, Restaurant, Table, MenuItem, Order;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    const { createManualOrder } = await import('./order.controller.js');
    await Order.init();
    app = express();
    app.use(express.json());
    app.post(
      '/test/:restaurantId/orders/manual',
      (req, _res, next) => {
        req.user = {
          id: 'test-owner',
          role: 'owner',
          restaurantId: req.params.restaurantId,
        };
        req.app.set('io', null);
        next();
      },
      createManualOrder
    );
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}),
      Table.deleteMany({}),
      MenuItem.deleteMany({}),
      Order.deleteMany({}),
    ]);
  });

  async function seed() {
    const restaurant = await Restaurant.create({
      name: 'Spot Map Cafe',
      slug: 'spot-map-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'delivery',
      owner: {
        name: 'Owner',
        email: 'owner-' + Math.random().toString(36).slice(2) + '@x.com',
        phone: '0000000000',
        passwordHash: 'h',
      },
      plan: { tier: 'starter', isActive: true },
      flags: { spotMapOrdering: true },
      settings: {
        gstRatePercent: 0,
        timezone: 'Asia/Kolkata',
        fastOrderMode: 'both',
      },
    });
    const menuItem = await MenuItem.create({
      restaurantId: restaurant._id,
      name: 'Espresso',
      price: 80,
      isAvailable: true,
      category: 'Beverages',
    });
    return { restaurant, menuItem };
  }

  test('counter/takeaway order gets orderNumber AND a daily tokenNumber when spotMapOrdering is true', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        orderType: 'counter',
        isTakeaway: true,
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }],
      });

    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);

    const order = await Order.findById(res.body._id).lean();
    assert.ok(order, 'Order should exist in DB');

    assert.match(order.orderNumber, /^ORD-\d{4}$/, 'orderNumber must match ORD-XXXX');
    // Daily-order-number feature: every order (takeaway included) gets a per-business-day token.
    assert.ok(Number.isInteger(order.tokenNumber) && order.tokenNumber >= 1, 'takeaway gets a daily tokenNumber');
  });
});
