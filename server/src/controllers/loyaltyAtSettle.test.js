/**
 * loyaltyAtSettle.test.js
 *
 * TDD: verify loyalty earn + redeem wiring inside settleCounterOrder.
 * Run RED first, implement in order.controller.js, then GREEN.
 *
 * Fixtures: Growth restaurant with loyalty enabled (earnPointsPer100:10,
 * redeemValuePerPoint:1, minRedeemPoints:50) + Customer (100 pts) +
 * unsettled counter order at Rs 300.
 */
import { describe, test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('loyaltyAtSettle (settleCounterOrder)', () => {
  let mongoServer, app;
  let Restaurant, Order, Customer, LoyaltyTransaction;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    Customer = (await import('../models/Customer.js')).default;
    LoyaltyTransaction = (await import('../models/LoyaltyTransaction.js')).default;

    // Ensure indexes are built before tests run
    await Order.init();
    await LoyaltyTransaction.init();

    const { settleCounterOrder } = await import('./order.controller.js');

    app = express();
    app.use(express.json());
    app.post(
      '/test/:restaurantId/orders/:orderId/settle',
      (req, _res, next) => {
        req.user = {
          id: new mongoose.Types.ObjectId().toString(),
          name: 'Test Cashier',
          role: 'cashier',
          restaurantId: req.params.restaurantId,
        };
        req.app.set('io', null);
        next();
      },
      settleCounterOrder,
    );
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    for (const coll of Object.values(mongoose.connection.collections)) {
      await coll.deleteMany({});
    }
  });

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  async function seedLoyaltyRestaurant() {
    return Restaurant.create({
      name: 'Loyalty Cafe',
      slug: 'loyalty-cafe-' + Date.now(),
      owner: {
        name: 'Owner',
        email: `owner-${Date.now()}@test.com`,
        phone: '9000000000',
        passwordHash: 'hash',
      },
      plan: { tier: 'growth', isActive: true },
      settings: {
        gstRatePercent: 0, // keep arithmetic simple (Rs 300 in, Rs 300 grandTotal)
        printerType: 'none',
        loyalty: {
          enabled: true,
          earnPointsPer100: 10,
          redeemValuePerPoint: 1,
          minRedeemPoints: 50,
        },
      },
    });
  }

  async function seedNoLoyaltyRestaurant() {
    return Restaurant.create({
      name: 'Basic Cafe',
      slug: 'basic-cafe-' + Date.now(),
      owner: {
        name: 'Owner',
        email: `owner2-${Date.now()}@test.com`,
        phone: '9000000001',
        passwordHash: 'hash',
      },
      // Starter plan: loyaltyProgram = false in plans.js
      plan: { tier: 'starter', isActive: true },
      settings: {
        gstRatePercent: 0,
        printerType: 'none',
        loyalty: {
          enabled: true, // flag is on but plan feature is off
          earnPointsPer100: 10,
          redeemValuePerPoint: 1,
          minRedeemPoints: 50,
        },
      },
    });
  }

  async function seedCustomerWithPoints(restaurantId, points = 100) {
    return Customer.create({
      restaurantId,
      phone: '9876543210',
      name: 'Test Customer',
      loyaltyPoints: points,
    });
  }

  async function seedCounterOrder(restaurantId, { total = 300, customerPhone = '9876543210' } = {}) {
    return Order.create({
      restaurantId,
      orderType: 'counter',
      tableType: 'counter',
      status: 'received',
      customerPhone,
      items: [
        {
          name: 'Coffee',
          price: 100,
          quantity: 3,
          originalPrice: 100,
        },
      ],
      subtotal: total,
      total,
      charges: [],
    });
  }

  // ---------------------------------------------------------------------------
  // Case 1: redeem 100 points on a Rs 300 order
  //   - discount: 100 pts * Rs 1/pt = Rs 100 off
  //   - net paid: Rs 200
  //   - earn: floor(200/100 * 10) = 20 pts
  //   - final balance: (100 - 100) + 20 = 20
  //   - txns: redeem(-100) + earn(+20) = 2
  // ---------------------------------------------------------------------------
  test('redeem 100 pts on Rs 300 order: total drops Rs 100, balance ends at 20, 2 txns', async () => {
    const { default: supertest } = await import('supertest');
    const restaurant = await seedLoyaltyRestaurant();
    const customer = await seedCustomerWithPoints(restaurant._id, 100);
    const order = await seedCounterOrder(restaurant._id, { customerPhone: '9876543210' });

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/${order._id}/settle`)
      .send({ paymentMethod: 'cash', loyaltyRedeemPoints: 100 });

    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);

    const savedOrder = await Order.findById(order._id).lean();
    assert.equal(savedOrder.payment?.status, 'paid', 'order should be paid');

    // grandTotal should have dropped by Rs 100 (the redemption amount)
    assert.equal(
      savedOrder.payment?.amount,
      200,
      `payment.amount should be 200 (300 - 100 redeemed), got ${savedOrder.payment?.amount}`,
    );

    // Customer balance: 100 - 100 (redeem) + 20 (earn on Rs 200) = 20
    const savedCustomer = await Customer.findById(customer._id).lean();
    assert.equal(savedCustomer.loyaltyPoints, 20, `customer balance should be 20, got ${savedCustomer.loyaltyPoints}`);

    // Two transactions: one redeem + one earn
    const txns = await LoyaltyTransaction.find({ restaurantId: restaurant._id, customerId: customer._id }).lean();
    assert.equal(txns.length, 2, `expected 2 txns, got ${txns.length}`);

    const redeemTxn = txns.find((t) => t.type === 'redeem');
    assert.ok(redeemTxn, 'redeem txn should exist');
    assert.equal(redeemTxn.points, -100, 'redeem txn points should be -100');

    const earnTxn = txns.find((t) => t.type === 'earn');
    assert.ok(earnTxn, 'earn txn should exist');
    assert.equal(earnTxn.points, 20, 'earn txn should be 20 pts (floor(200/100*10))');
  });

  // ---------------------------------------------------------------------------
  // Case 2: settle with NO loyaltyRedeemPoints — only earn, no redeem
  // ---------------------------------------------------------------------------
  test('settle without loyaltyRedeemPoints: only earn txn created', async () => {
    const { default: supertest } = await import('supertest');
    const restaurant = await seedLoyaltyRestaurant();
    const customer = await seedCustomerWithPoints(restaurant._id, 100);
    const order = await seedCounterOrder(restaurant._id, { customerPhone: '9876543210' });

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/${order._id}/settle`)
      .send({ paymentMethod: 'cash' });

    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);

    const savedOrder = await Order.findById(order._id).lean();
    assert.equal(savedOrder.payment?.status, 'paid', 'order should be paid');
    // Full Rs 300 charged (no redeem)
    assert.equal(savedOrder.payment?.amount, 300, `payment.amount should be 300, got ${savedOrder.payment?.amount}`);

    // Earn only: floor(300/100 * 10) = 30 pts added to existing 100 = 130
    const savedCustomer = await Customer.findById(customer._id).lean();
    assert.equal(savedCustomer.loyaltyPoints, 130, `balance should be 130, got ${savedCustomer.loyaltyPoints}`);

    const txns = await LoyaltyTransaction.find({ restaurantId: restaurant._id, customerId: customer._id }).lean();
    assert.equal(txns.length, 1, `expected 1 earn txn, got ${txns.length}`);
    assert.equal(txns[0].type, 'earn', 'txn should be earn');
    assert.equal(txns[0].points, 30, 'earn should be 30 pts');
  });

  // ---------------------------------------------------------------------------
  // Case 3: loyaltyRedeemPoints > balance → 400, order NOT settled
  // ---------------------------------------------------------------------------
  test('loyaltyRedeemPoints > balance: 400, order stays unpaid', async () => {
    const { default: supertest } = await import('supertest');
    const restaurant = await seedLoyaltyRestaurant();
    await seedCustomerWithPoints(restaurant._id, 100);
    const order = await seedCounterOrder(restaurant._id, { customerPhone: '9876543210' });

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/${order._id}/settle`)
      .send({ paymentMethod: 'cash', loyaltyRedeemPoints: 200 }); // 200 > 100 balance

    assert.equal(res.status, 400, `expected 400, got ${res.status}: ${JSON.stringify(res.body)}`);
    assert.ok(res.body?.error, 'error message should be present');

    // Order must remain unsettled
    const savedOrder = await Order.findById(order._id).lean();
    assert.notEqual(savedOrder.payment?.status, 'paid', 'order must NOT be paid after rejected redeem');

    // No txns should exist
    const txns = await LoyaltyTransaction.find({ restaurantId: restaurant._id }).lean();
    assert.equal(txns.length, 0, 'no loyalty txns should be created when redeem fails');
  });

  // ---------------------------------------------------------------------------
  // Case 4: loyalty-DISABLED restaurant — settle works, no earn/redeem txns
  // ---------------------------------------------------------------------------
  test('loyalty-disabled restaurant: settle unchanged, no loyalty txns', async () => {
    const { default: supertest } = await import('supertest');
    const restaurant = await seedNoLoyaltyRestaurant();
    const order = await seedCounterOrder(restaurant._id, { customerPhone: '9876543210' });

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/${order._id}/settle`)
      .send({ paymentMethod: 'cash', loyaltyRedeemPoints: 50 });

    // Settle must succeed even when loyalty is disabled
    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);

    const savedOrder = await Order.findById(order._id).lean();
    assert.equal(savedOrder.payment?.status, 'paid', 'order should be paid');
    assert.equal(savedOrder.payment?.amount, 300, 'full Rs 300 charged (no loyalty discount)');

    // No loyalty transactions of any kind
    const txns = await LoyaltyTransaction.find({ restaurantId: restaurant._id }).lean();
    assert.equal(txns.length, 0, 'no loyalty txns when loyalty is disabled');
  });
});
