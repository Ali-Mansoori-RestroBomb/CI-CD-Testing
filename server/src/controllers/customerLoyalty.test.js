/**
 * customerLoyalty — integration tests
 *
 * Covers:
 *   GET  /:rid/customers/:customerId/loyalty        → { balance, transactions }
 *   POST /:rid/customers/:customerId/loyalty/adjust → { balance }
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *   node --test --test-timeout=60000 src/controllers/customerLoyalty.test.js
 */

import { describe, test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('customerLoyalty endpoints', () => {
  let mongoServer, app;
  let Restaurant, Customer, LoyaltyTransaction;
  let restaurant, customer;

  const ownerId = new mongoose.Types.ObjectId();

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);

    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant       = (await import('../models/Restaurant.js')).default;
    Customer         = (await import('../models/Customer.js')).default;
    LoyaltyTransaction = (await import('../models/LoyaltyTransaction.js')).default;

    const { getCustomerLoyalty, adjustCustomerLoyalty } = await import('./customer.controller.js');

    app = express();
    app.use(express.json());

    function stubAuth(req, _res, next) {
      req.user = {
        id: ownerId.toString(),
        name: 'Test Owner',
        role: 'owner',
        restaurantId: req.params.restaurantId,
      };
      next();
    }

    app.get(
      '/test/:restaurantId/customers/:customerId/loyalty',
      stubAuth,
      getCustomerLoyalty
    );
    app.post(
      '/test/:restaurantId/customers/:customerId/loyalty/adjust',
      stubAuth,
      adjustCustomerLoyalty
    );
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}),
      Customer.deleteMany({}),
      LoyaltyTransaction.deleteMany({}),
    ]);

    restaurant = await Restaurant.create({
      name: 'Loyalty Test Cafe',
      slug: 'loyalty-test-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'delivery',
      owner: {
        name: 'Owner',
        email: 'owner-' + Math.random().toString(36).slice(2) + '@x.com',
        phone: '0000000000',
        passwordHash: 'h',
      },
      plan: { tier: 'growth', isActive: true },
    });

    customer = await Customer.create({
      restaurantId: restaurant._id,
      phone: '9999999999',
      name: 'Test Customer',
      loyaltyPoints: 30,
    });

    // Seed 2 transactions: older earn, newer earn — newest first when sorted desc
    const base = new Date('2026-01-01T10:00:00Z');
    await LoyaltyTransaction.create({
      restaurantId: restaurant._id,
      customerId: customer._id,
      type: 'earn',
      points: 10,
      balanceAfter: 10,
      createdAt: base,
      updatedAt: base,
    });
    // Newer: created 1 day later
    const later = new Date('2026-01-02T10:00:00Z');
    await LoyaltyTransaction.create({
      restaurantId: restaurant._id,
      customerId: customer._id,
      type: 'earn',
      points: 20,
      balanceAfter: 30,
      createdAt: later,
      updatedAt: later,
    });
  });

  // --- getCustomerLoyalty ---

  test('GET loyalty → { balance: 30, transactions: [2 rows, newest first] }', async () => {
    const { default: supertest } = await import('supertest');

    const res = await supertest(app)
      .get(`/test/${restaurant._id}/customers/${customer._id}/loyalty`);

    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.balance, 30);
    assert.ok(Array.isArray(res.body.transactions), 'transactions should be an array');
    assert.equal(res.body.transactions.length, 2);

    // Newest first: points 20 before points 10
    assert.equal(res.body.transactions[0].points, 20, 'first txn should be the newer one (points 20)');
    assert.equal(res.body.transactions[1].points, 10, 'second txn should be the older one (points 10)');
  });

  test('GET loyalty with unknown customerId → 404', async () => {
    const { default: supertest } = await import('supertest');
    const fakeId = new mongoose.Types.ObjectId();

    const res = await supertest(app)
      .get(`/test/${restaurant._id}/customers/${fakeId}/loyalty`);

    assert.equal(res.status, 404);
    assert.ok(res.body.error);
  });

  // --- adjustCustomerLoyalty ---

  test('POST loyalty/adjust { points: 20, note: "bonus" } → balance 50 + adjust txn logged', async () => {
    const { default: supertest } = await import('supertest');

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/customers/${customer._id}/loyalty/adjust`)
      .send({ points: 20, note: 'bonus' });

    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.balance, 50);

    // Verify a new 'adjust' txn was created in DB
    const txn = await LoyaltyTransaction.findOne({
      customerId: customer._id,
      type: 'adjust',
      points: 20,
    }).lean();
    assert.ok(txn, 'adjust transaction should exist in DB');
    assert.equal(txn.note, 'bonus');
    assert.equal(txn.balanceAfter, 50);

    // Verify customer balance updated in DB
    const updated = await Customer.findById(customer._id).lean();
    assert.equal(updated.loyaltyPoints, 50);
  });

  test('POST loyalty/adjust { points: -100 } → 400 (would go below 0, balance unchanged)', async () => {
    const { default: supertest } = await import('supertest');

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/customers/${customer._id}/loyalty/adjust`)
      .send({ points: -100 });

    assert.equal(res.status, 400, `expected 400, got ${res.status}: ${JSON.stringify(res.body)}`);
    assert.ok(res.body.error);

    // Balance must not have changed
    const unchanged = await Customer.findById(customer._id).lean();
    assert.equal(unchanged.loyaltyPoints, 30, 'balance should remain 30 after failed adjust');
  });

  test('POST loyalty/adjust with unknown customerId → 404', async () => {
    const { default: supertest } = await import('supertest');
    const fakeId = new mongoose.Types.ObjectId();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/customers/${fakeId}/loyalty/adjust`)
      .send({ points: 10 });

    assert.equal(res.status, 404);
    assert.ok(res.body.error);
  });
});
