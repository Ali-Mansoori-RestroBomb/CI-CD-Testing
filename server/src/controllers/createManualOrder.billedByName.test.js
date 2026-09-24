// createManualOrder — stamps the punching staff's name onto the order
// (Order.billedByName), so the classic bill's "Cashier:" line can name the
// captain who rang it up instead of printing blank forever.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('createManualOrder — billedByName', () => {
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
        // Mirrors what auth.middleware.js's ALLOW-LIST now puts on req.user
        // for a real staff login — this stubs that directly rather than
        // routing through login(), which is covered separately.
        req.user = { id: 'staff-1', role: 'captain', restaurantId: req.params.restaurantId, name: req.headers['x-test-name'] || null };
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
    await Promise.all([Restaurant.deleteMany({}), Table.deleteMany({}), MenuItem.deleteMany({}), Order.deleteMany({})]);
  });

  async function seed() {
    const restaurant = await Restaurant.create({
      name: 'Billed-By Cafe',
      slug: 'billedby-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'delivery',
      owner: { name: 'Owner', email: 'owner-' + Math.random().toString(36).slice(2) + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { gstRatePercent: 0, timezone: 'Asia/Kolkata' },
    });
    const table = await Table.create({
      restaurantId: restaurant._id, tableNumber: 5,
      qrToken: 'qr-bb-' + Math.random().toString(36).slice(2), isActive: true,
    });
    const menuItem = await MenuItem.create({
      restaurantId: restaurant._id, name: 'Thali', price: 100, isAvailable: true, category: 'Meals',
    });
    return { restaurant, table, menuItem };
  }

  test('punch stamps the logged-in captain\'s name onto the order', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table, menuItem } = await seed();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .set('x-test-name', 'Ravi Captain')
      .send({ tableId: table._id.toString(), items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }] });

    assert.equal(res.status, 201, JSON.stringify(res.body));
    const order = await Order.findOne({ restaurantId: restaurant._id }).lean();
    assert.equal(order.billedByName, 'Ravi Captain');
  });

  test('a login with no name on the token leaves the field unset, not "null" or "undefined" as text', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table, menuItem } = await seed();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({ tableId: table._id.toString(), items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }] });

    assert.equal(res.status, 201, JSON.stringify(res.body));
    const order = await Order.findOne({ restaurantId: restaurant._id }).lean();
    assert.equal(order.billedByName, undefined);
  });
});
