import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('Loyalty schema + plan feature', () => {
  let mongoServer;
  let Customer, Restaurant, LoyaltyTransaction;
  let hasPlanFeature;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Customer = (await import('./Customer.js')).default;
    Restaurant = (await import('./Restaurant.js')).default;
    LoyaltyTransaction = (await import('./LoyaltyTransaction.js')).default;
    ({ hasPlanFeature } = await import('../config/plans.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      Customer.deleteMany({}),
      Restaurant.deleteMany({}),
      LoyaltyTransaction.deleteMany({}),
    ]);
  });

  // --- Customer ---

  test('Customer: loyaltyPoints defaults to 0', async () => {
    const c = await Customer.create({
      restaurantId: new mongoose.Types.ObjectId(),
      phone: '9876543210',
    });
    assert.equal(c.loyaltyPoints, 0);
  });

  test('Customer: loyaltyPoints stores a positive value', async () => {
    const c = await Customer.create({
      restaurantId: new mongoose.Types.ObjectId(),
      phone: '9123456789',
      loyaltyPoints: 50,
    });
    const reloaded = await Customer.findById(c._id).lean();
    assert.equal(reloaded.loyaltyPoints, 50);
  });

  // --- Restaurant ---

  test('Restaurant: settings.loyalty defaults (enabled=false, numerics=0)', async () => {
    const r = await Restaurant.create({
      name: 'Test Restaurant',
      owner: {
        name: 'Owner',
        email: 'owner-' + Date.now() + '@test.com',
        phone: '9999999999',
        passwordHash: 'hash',
      },
    });
    const reloaded = await Restaurant.findById(r._id).lean();
    assert.equal(reloaded.settings.loyalty.enabled, false);
    assert.equal(reloaded.settings.loyalty.earnPointsPer100, 0);
    assert.equal(reloaded.settings.loyalty.redeemValuePerPoint, 0);
    assert.equal(reloaded.settings.loyalty.minRedeemPoints, 0);
  });

  test('Restaurant: settings.loyalty stores overridden values', async () => {
    const r = await Restaurant.create({
      name: 'Loyalty Cafe',
      owner: {
        name: 'Owner',
        email: 'loyalty-owner-' + Date.now() + '@test.com',
        phone: '9888888888',
        passwordHash: 'hash',
      },
      settings: {
        loyalty: {
          enabled: true,
          earnPointsPer100: 5,
          redeemValuePerPoint: 0.5,
          minRedeemPoints: 20,
        },
      },
    });
    const reloaded = await Restaurant.findById(r._id).lean();
    assert.equal(reloaded.settings.loyalty.enabled, true);
    assert.equal(reloaded.settings.loyalty.earnPointsPer100, 5);
    assert.equal(reloaded.settings.loyalty.redeemValuePerPoint, 0.5);
    assert.equal(reloaded.settings.loyalty.minRedeemPoints, 20);
  });

  // --- LoyaltyTransaction ---

  test('LoyaltyTransaction: create earn txn and reload', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const customerId = new mongoose.Types.ObjectId();
    const orderId = new mongoose.Types.ObjectId();

    const txn = await LoyaltyTransaction.create({
      restaurantId,
      customerId,
      type: 'earn',
      points: 5,
      balanceAfter: 5,
      orderId,
    });

    const reloaded = await LoyaltyTransaction.findById(txn._id).lean();
    assert.ok(reloaded, 'transaction should exist after reload');
    assert.equal(reloaded.type, 'earn');
    assert.equal(reloaded.points, 5);
    assert.equal(reloaded.balanceAfter, 5);
    assert.deepEqual(reloaded.orderId.toString(), orderId.toString());
    assert.ok(reloaded.createdAt instanceof Date);
  });

  test('LoyaltyTransaction: partial-unique index blocks duplicate earn on same orderId', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const customerId = new mongoose.Types.ObjectId();
    const orderId = new mongoose.Types.ObjectId();

    await LoyaltyTransaction.create({
      restaurantId,
      customerId,
      type: 'earn',
      points: 5,
      balanceAfter: 5,
      orderId,
    });

    await assert.rejects(
      () => LoyaltyTransaction.create({
        restaurantId,
        customerId,
        type: 'earn',
        points: 5,
        balanceAfter: 10,
        orderId,
      }),
      /duplicate/i,
    );
  });

  test('LoyaltyTransaction: partial-unique does NOT block redeem/adjust with same orderId', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const customerId = new mongoose.Types.ObjectId();
    const orderId = new mongoose.Types.ObjectId();

    // earn on this orderId
    await LoyaltyTransaction.create({
      restaurantId, customerId, type: 'earn', points: 5, balanceAfter: 5, orderId,
    });
    // redeem referencing the same orderId — must succeed (index only covers type='earn')
    const redeem = await LoyaltyTransaction.create({
      restaurantId, customerId, type: 'redeem', points: -3, balanceAfter: 2, orderId,
    });
    assert.equal(redeem.type, 'redeem');
  });

  test('LoyaltyTransaction: partial-unique does NOT block txns without orderId', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const customerId = new mongoose.Types.ObjectId();

    // two earn txns with NO orderId (e.g. manual adjustments) — must both succeed
    const a1 = await LoyaltyTransaction.create({
      restaurantId, customerId, type: 'earn', points: 10, balanceAfter: 10,
    });
    const a2 = await LoyaltyTransaction.create({
      restaurantId, customerId, type: 'earn', points: 5, balanceAfter: 15,
    });
    assert.equal(a1.type, 'earn');
    assert.equal(a2.type, 'earn');
  });

  test('LoyaltyTransaction: partial-unique index blocks duplicate earn on same sessionId', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const customerId = new mongoose.Types.ObjectId();
    const sessionId = new mongoose.Types.ObjectId();

    await LoyaltyTransaction.create({
      restaurantId, customerId, type: 'earn', points: 8, balanceAfter: 8, sessionId,
    });

    await assert.rejects(
      () => LoyaltyTransaction.create({
        restaurantId, customerId, type: 'earn', points: 8, balanceAfter: 16, sessionId,
      }),
      /duplicate/i,
    );
  });

  // --- Plans ---

  test('hasPlanFeature: loyaltyProgram is false for starter', () => {
    const restaurant = { plan: { tier: 'starter', isActive: true } };
    assert.equal(hasPlanFeature(restaurant, 'loyaltyProgram'), false);
  });

  test('hasPlanFeature: loyaltyProgram is true for growth', () => {
    const restaurant = { plan: { tier: 'growth', isActive: true } };
    assert.equal(hasPlanFeature(restaurant, 'loyaltyProgram'), true);
  });

  test('hasPlanFeature: loyaltyProgram is true for pro', () => {
    const restaurant = { plan: { tier: 'pro', isActive: true } };
    assert.equal(hasPlanFeature(restaurant, 'loyaltyProgram'), true);
  });

  test('hasPlanFeature: loyaltyProgram is true for enterprise', () => {
    const restaurant = { plan: { tier: 'enterprise', isActive: true } };
    assert.equal(hasPlanFeature(restaurant, 'loyaltyProgram'), true);
  });
});
