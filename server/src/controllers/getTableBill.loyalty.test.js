/**
 * getTableBill.loyalty.test.js
 *
 * Fix 1 — bill payload includes a `loyalty` field when:
 *   a) restaurant has loyaltyProgram plan feature + settings.loyalty.enabled = true
 *   b) the open session has a customerPhone that resolves to a Customer row
 *
 * Also verifies:
 *   - loyalty.enabled = false when plan feature is off
 *   - loyalty.enabled = false when session has no phone
 *   - loyalty.balance matches Customer.loyaltyPoints
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *   node --test --test-timeout=60000 src/controllers/getTableBill.loyalty.test.js
 */

import { describe, test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

describe('getTableBill — loyalty field', () => {
  let mongoServer, app;
  let Restaurant, Table, TableSession, Order, Customer;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Order = (await import('../models/Order.js')).default;
    Customer = (await import('../models/Customer.js')).default;

    await Order.init();

    const { getTableBill } = await import('./table.controller.js');

    app = express();
    app.use(express.json());
    app.get(
      '/test/:restaurantId/tables/:tableId/bill',
      (req, _res, next) => {
        req.user = {
          id: new mongoose.Types.ObjectId().toString(),
          role: 'owner',
          restaurantId: req.params.restaurantId,
        };
        next();
      },
      getTableBill,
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
      TableSession.deleteMany({}),
      Order.deleteMany({}),
      Customer.deleteMany({}),
    ]);
  });

  async function seedRestaurant({ loyaltyEnabled = true, planTier = 'growth' } = {}) {
    return Restaurant.create({
      name: 'Loyalty Bill Cafe',
      slug: 'loyalty-bill-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      owner: {
        name: 'Owner',
        email: 'owner-lb-' + Math.random().toString(36).slice(2) + '@test.com',
        phone: '9999999999',
        passwordHash: 'h',
      },
      plan: { tier: planTier, isActive: true },
      settings: {
        loyalty: {
          enabled: loyaltyEnabled,
          earnPointsPer100: 10,
          redeemValuePerPoint: 1,
          minRedeemPoints: 50,
        },
      },
    });
  }

  async function seedTableSessionOrder(restaurantId, { customerPhone = '' } = {}) {
    const table = await Table.create({
      restaurantId,
      tableNumber: 1,
      qrToken: 'qr-lb-' + Math.random().toString(36).slice(2),
    });
    const session = await TableSession.create({
      restaurantId,
      tableId: table._id,
      startedAt: new Date(),
      customerPhone,
    });
    await Order.create({
      restaurantId,
      tableId: table._id,
      sessionId: session._id,
      orderType: 'dine_in',
      status: 'received',
      items: [{ name: 'Chai', price: 50, quantity: 2 }],
      subtotal: 100,
      total: 100,
    });
    return { table, session };
  }

  test('loyalty.enabled=true + balance when plan has loyaltyProgram and session has phone', async () => {
    const restaurant = await seedRestaurant({ loyaltyEnabled: true, planTier: 'growth' });
    const phone = '9123456789';
    const { table } = await seedTableSessionOrder(restaurant._id, { customerPhone: phone });

    // Create customer with some points
    await Customer.create({ restaurantId: restaurant._id, phone, loyaltyPoints: 150 });

    const res = await request(app)
      .get(`/test/${restaurant._id}/tables/${table._id}/bill`);

    assert.strictEqual(res.status, 200);
    assert.ok(res.body.loyalty, 'loyalty field should be present');
    assert.strictEqual(res.body.loyalty.enabled, true);
    assert.strictEqual(res.body.loyalty.balance, 150);
    assert.strictEqual(res.body.loyalty.redeemValuePerPoint, 1);
    assert.strictEqual(res.body.loyalty.minRedeemPoints, 50);
  });

  test('loyalty.enabled=false when plan tier is starter (no loyaltyProgram feature)', async () => {
    const restaurant = await seedRestaurant({ loyaltyEnabled: true, planTier: 'starter' });
    const phone = '9123456789';
    const { table } = await seedTableSessionOrder(restaurant._id, { customerPhone: phone });
    await Customer.create({ restaurantId: restaurant._id, phone, loyaltyPoints: 80 });

    const res = await request(app)
      .get(`/test/${restaurant._id}/tables/${table._id}/bill`);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.loyalty.enabled, false);
  });

  test('loyalty.enabled=false when settings.loyalty.enabled=false even if plan has feature', async () => {
    const restaurant = await seedRestaurant({ loyaltyEnabled: false, planTier: 'growth' });
    const phone = '9000000000';
    const { table } = await seedTableSessionOrder(restaurant._id, { customerPhone: phone });
    await Customer.create({ restaurantId: restaurant._id, phone, loyaltyPoints: 200 });

    const res = await request(app)
      .get(`/test/${restaurant._id}/tables/${table._id}/bill`);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.loyalty.enabled, false);
  });

  test('loyalty.enabled=false when session has no customerPhone', async () => {
    const restaurant = await seedRestaurant({ loyaltyEnabled: true, planTier: 'growth' });
    const { table } = await seedTableSessionOrder(restaurant._id, { customerPhone: '' });

    const res = await request(app)
      .get(`/test/${restaurant._id}/tables/${table._id}/bill`);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.loyalty.enabled, false);
  });

  test('loyalty.balance=0 for a new customer (first visit)', async () => {
    const restaurant = await seedRestaurant({ loyaltyEnabled: true, planTier: 'growth' });
    const phone = '8888888888';
    const { table } = await seedTableSessionOrder(restaurant._id, { customerPhone: phone });
    // No Customer row — loyalty.service will upsert one with 0 points

    const res = await request(app)
      .get(`/test/${restaurant._id}/tables/${table._id}/bill`);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.loyalty.enabled, true);
    assert.strictEqual(res.body.loyalty.balance, 0);
  });
});
