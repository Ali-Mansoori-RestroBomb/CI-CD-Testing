import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('createManualOrder billing payload', () => {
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
    // Ensure indexes are built before tests run so index-collision behaviour
    // is deterministic across the suite.
    await Order.init();
    app = express();
    app.use(express.json());
    // stub auth — createManualOrder uses assertRestaurantMatch(req).
    // Stamp req.user inside the route handler chain so req.params is populated.
    app.post(
      '/test/:restaurantId/orders/manual',
      (req, _res, next) => {
        req.user = {
          id: 'test-owner',
          role: 'owner',
          restaurantId: req.params.restaurantId,
        };
        // Provide an io stub so socket emits are no-ops.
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

  /** Seed Restaurant + a single MenuItem; counter Table is auto-created by the controller. */
  async function seed() {
    const restaurant = await Restaurant.create({
      name: 'GST Test Cafe',
      slug: 'gst-test-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'delivery',
      owner: {
        name: 'Owner',
        email: 'owner-' + Math.random().toString(36).slice(2) + '@x.com',
        phone: '0000000000',
        passwordHash: 'h',
      },
      plan: { tier: 'starter', isActive: true },
      settings: { gstRatePercent: 5, timezone: 'Asia/Kolkata' },
    });
    const menuItem = await MenuItem.create({
      restaurantId: restaurant._id,
      name: 'Tea',
      price: 50,
      isAvailable: true,
      category: 'Beverages',
    });
    return { restaurant, menuItem };
  }

  test('valid B2B billing persists to the new Order', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed();
    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        orderType: 'counter',
        items: [{ menuItemId: menuItem._id.toString(), quantity: 2 }],
        billing: { gstin: '27AAAPL1234C1Z9', legalName: 'Acme Pvt Ltd', isB2B: true },
      });
    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    const reloaded = await Order.findById(res.body._id).lean();
    assert.ok(reloaded, 'Order should exist');
    assert.equal(reloaded.billing.gstin, '27AAAPL1234C1Z9');
    assert.equal(reloaded.billing.legalName, 'Acme Pvt Ltd');
    assert.equal(reloaded.billing.isB2B, true);
  });

  test('invalid GSTIN → 400', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed();
    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        orderType: 'counter',
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }],
        billing: { gstin: 'INVALID', legalName: 'X', isB2B: true },
      });
    assert.equal(res.status, 400);
    assert.match(res.body.error || '', /GSTIN/);
    // Confirm no Order leaked through despite the validation failure.
    const count = await Order.countDocuments({ restaurantId: restaurant._id });
    assert.equal(count, 0, 'no Order should be created when billing validation fails');
  });

  test('no billing field → defaults persist', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed();
    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        orderType: 'counter',
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }],
      });
    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    const reloaded = await Order.findById(res.body._id).lean();
    assert.ok(reloaded, 'Order should exist');
    assert.equal(reloaded.billing.isB2B, false);
    assert.equal(reloaded.billing.gstin, null);
    assert.equal(reloaded.billing.legalName, null);
  });
});
