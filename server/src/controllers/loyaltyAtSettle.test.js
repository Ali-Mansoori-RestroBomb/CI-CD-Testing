/**
 * loyaltyAtSettle.test.js
 *
 * TDD: verify loyalty earn + redeem wiring inside:
 *   - settleCounterOrder  (original 4 cases)
 *   - createManualOrder pay-&-punch  (Cases 5-6, RED/GREEN bug coverage)
 *   - markBillDone        (Case 7)
 *
 * Cases 5-6 are the critical regression guard for the missing `plan` select
 * bug in createManualOrder: before the fix `.select('settings name flags')`
 * omitted `plan`, so hasPlanFeature always got undefined tier → starter →
 * loyaltyProgram=false → loyalty silently never fired.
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

// =============================================================================
// Cases 5-6: createManualOrder pay-&-punch loyalty
//
// CRITICAL regression guard: before the fix, createManualOrder called
//   Restaurant.findById(restaurantId).select('settings name flags')
// omitting `plan`. hasPlanFeature(restaurant, 'loyaltyProgram') then reads
// restaurant.plan.tier which is undefined → falls through to 'starter' →
// loyaltyProgram feature is OFF → earn/redeem silently skipped.
//
// These tests MUST be RED before the fix (no loyalty txns created) and
// GREEN after (txns created + balance updated).
// =============================================================================
describe('loyaltyAtSettle (createManualOrder pay-&-punch)', () => {
  let mongoServer2, app2;
  let Restaurant2, Order2, Customer2, LoyaltyTransaction2, MenuItem2;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer2 = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    // Suite 1's after() already called mongoose.disconnect().
    // node:test runs top-level describe blocks sequentially, so suite 1 is
    // fully torn down before this before() runs.
    await mongoose.connect(mongoServer2.getUri());

    Restaurant2 = (await import('../models/Restaurant.js')).default;
    Order2 = (await import('../models/Order.js')).default;
    Customer2 = (await import('../models/Customer.js')).default;
    LoyaltyTransaction2 = (await import('../models/LoyaltyTransaction.js')).default;
    MenuItem2 = (await import('../models/MenuItem.js')).default;

    await Order2.init();
    await LoyaltyTransaction2.init();
    await MenuItem2.init();

    const { createManualOrder } = await import('./order.controller.js');

    app2 = express();
    app2.use(express.json());
    app2.post(
      '/manual/:restaurantId/orders',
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
      createManualOrder,
    );
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer2.stop();
  });

  beforeEach(async () => {
    for (const coll of Object.values(mongoose.connection.collections)) {
      await coll.deleteMany({});
    }
  });

  async function seedGrowthRestaurant() {
    return Restaurant2.create({
      name: 'Growth Cafe',
      slug: 'growth-cafe-manual-' + Date.now(),
      owner: {
        name: 'Owner',
        email: `owner-manual-${Date.now()}@test.com`,
        phone: '9000000002',
        passwordHash: 'hash',
      },
      plan: { tier: 'growth', isActive: true },
      settings: {
        gstRatePercent: 0,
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

  async function seedMenuItem(restaurantId, { price = 100 } = {}) {
    return MenuItem2.create({
      restaurantId,
      category: 'Beverages',
      name: 'Cappuccino',
      price,
      isAvailable: true,
      availabilityMode: 'manual',
    });
  }

  async function seedCustomerWithPoints2(restaurantId, points = 100) {
    return Customer2.create({
      restaurantId,
      phone: '9876543210',
      name: 'Test Customer',
      loyaltyPoints: points,
    });
  }

  // ---------------------------------------------------------------------------
  // Case 5: createManualOrder redeem 100 pts on Rs 300 order (pay-&-punch)
  //
  // RED proof: before the plan-select fix, hasPlanFeature gets undefined plan
  // so loyaltyEnabled is false → no txns, payment.amount stays 300.
  // GREEN: txns created, payment.amount = 200, balance = 20.
  // ---------------------------------------------------------------------------
  test('createManualOrder pay-&-punch: redeem 100pts on Rs 300, balance ends at 20, 2 txns', async () => {
    const { default: supertest } = await import('supertest');
    const restaurant = await seedGrowthRestaurant();
    const item = await seedMenuItem(restaurant._id, { price: 100 });
    await seedCustomerWithPoints2(restaurant._id, 100);

    const res = await supertest(app2)
      .post(`/manual/${restaurant._id}/orders`)
      .send({
        orderType: 'counter',
        items: [{ menuItemId: item._id.toString(), quantity: 3, price: 100 }],
        customerPhone: '9876543210',
        customerName: 'Test Customer',
        paymentMethod: 'cash',
        loyaltyRedeemPoints: 100,
      });

    // createManualOrder returns 201 Created
    assert.equal(
      res.status,
      201,
      `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`,
    );

    const order = await Order2.findOne({ restaurantId: restaurant._id }).lean();
    assert.ok(order, 'order should exist');
    assert.equal(order.payment?.status, 'paid', 'order should be paid');

    // grandTotal must be reduced by the 100-pt redemption (Rs 100 off Rs 300)
    assert.equal(
      order.payment?.amount,
      200,
      `payment.amount should be 200 (300 - 100 redeem), got ${order.payment?.amount}. ` +
      'If this fails BEFORE the plan-select fix, it proves the bug: plan was not selected ' +
      'so loyaltyEnabled was false and redemption never applied.',
    );

    // Balance: 100 - 100 (redeem) + floor(200/100*10) = 20 earn = 20
    const savedCustomer = await Customer2.findOne({ restaurantId: restaurant._id }).lean();
    assert.equal(
      savedCustomer.loyaltyPoints,
      20,
      `balance should be 20, got ${savedCustomer.loyaltyPoints}`,
    );

    const txns = await LoyaltyTransaction2.find({ restaurantId: restaurant._id }).lean();
    assert.equal(txns.length, 2, `expected 2 txns (redeem+earn), got ${txns.length}`);

    const redeemTxn = txns.find((t) => t.type === 'redeem');
    assert.ok(redeemTxn, 'redeem txn must exist');
    assert.equal(redeemTxn.points, -100, 'redeem txn should be -100');

    const earnTxn = txns.find((t) => t.type === 'earn');
    assert.ok(earnTxn, 'earn txn must exist');
    assert.equal(earnTxn.points, 20, 'earn should be 20 pts on Rs 200 net');
  });

  // ---------------------------------------------------------------------------
  // Case 6: createManualOrder NO redeem (pay-&-punch earn-only)
  //
  // RED: before fix, no txns at all. GREEN: 1 earn txn, balance = 130.
  // ---------------------------------------------------------------------------
  test('createManualOrder pay-&-punch earn-only: no redeem → 1 earn txn, balance 130', async () => {
    const { default: supertest } = await import('supertest');
    const restaurant = await seedGrowthRestaurant();
    const item = await seedMenuItem(restaurant._id, { price: 100 });
    await seedCustomerWithPoints2(restaurant._id, 100);

    const res = await supertest(app2)
      .post(`/manual/${restaurant._id}/orders`)
      .send({
        orderType: 'counter',
        items: [{ menuItemId: item._id.toString(), quantity: 3, price: 100 }],
        customerPhone: '9876543210',
        customerName: 'Test Customer',
        paymentMethod: 'cash',
        // No loyaltyRedeemPoints → earn only
      });

    // createManualOrder returns 201 Created
    assert.equal(
      res.status,
      201,
      `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`,
    );

    const order = await Order2.findOne({ restaurantId: restaurant._id }).lean();
    assert.equal(order.payment?.status, 'paid', 'order should be paid');
    assert.equal(
      order.payment?.amount,
      300,
      `payment.amount should be 300 (no redeem), got ${order.payment?.amount}`,
    );

    // Earn only: floor(300/100 * 10) = 30; 100 + 30 = 130
    const savedCustomer = await Customer2.findOne({ restaurantId: restaurant._id }).lean();
    assert.equal(
      savedCustomer.loyaltyPoints,
      130,
      `balance should be 130, got ${savedCustomer.loyaltyPoints}. ` +
      'If 100 (unchanged) BEFORE the fix: plan was missing from select → earn never ran.',
    );

    const txns = await LoyaltyTransaction2.find({ restaurantId: restaurant._id }).lean();
    assert.equal(txns.length, 1, `expected 1 earn txn, got ${txns.length}`);
    assert.equal(txns[0].type, 'earn', 'txn should be earn');
    assert.equal(txns[0].points, 30, 'earn should be 30 pts on Rs 300');
  });
});

// =============================================================================
// Case 7: markBillDone loyalty (dine-in settle)
// =============================================================================
describe('loyaltyAtSettle (markBillDone)', () => {
  let mongoServer3, app3;
  let Restaurant3, Order3, Customer3, LoyaltyTransaction3, Table3, TableSession3;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer3 = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    // Suite 2's after() already called mongoose.disconnect().
    await mongoose.connect(mongoServer3.getUri());

    Restaurant3 = (await import('../models/Restaurant.js')).default;
    Order3 = (await import('../models/Order.js')).default;
    Customer3 = (await import('../models/Customer.js')).default;
    LoyaltyTransaction3 = (await import('../models/LoyaltyTransaction.js')).default;
    Table3 = (await import('../models/Table.js')).default;
    TableSession3 = (await import('../models/TableSession.js')).default;

    await Order3.init();
    await LoyaltyTransaction3.init();
    await TableSession3.init();

    const { markBillDone } = await import('../controllers/table.controller.js');

    app3 = express();
    app3.use(express.json());
    app3.post(
      '/test/:restaurantId/tables/:tableId/bill/done',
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
      markBillDone,
    );
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer3.stop();
  });

  beforeEach(async () => {
    for (const coll of Object.values(mongoose.connection.collections)) {
      await coll.deleteMany({});
    }
  });

  async function seedGrowthRestaurantBill() {
    return Restaurant3.create({
      name: 'Bill Cafe',
      slug: 'bill-cafe-' + Date.now(),
      owner: {
        name: 'Owner',
        email: `owner-bill-${Date.now()}@test.com`,
        phone: '9000000003',
        passwordHash: 'hash',
      },
      plan: { tier: 'growth', isActive: true },
      settings: {
        gstRatePercent: 0,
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

  // ---------------------------------------------------------------------------
  // Case 7: markBillDone redeem 50 pts on a Rs 200 dine-in session
  //   - discount: 50 pts * Rs 1/pt = Rs 50 off
  //   - net paid: Rs 150
  //   - earn: floor(150/100 * 10) = 15 pts
  //   - final balance: (100 - 50) + 15 = 65
  //   - txns: redeem(-50) + earn(+15) = 2; earn keyed on sessionId
  // ---------------------------------------------------------------------------
  test('markBillDone: redeem 50pts on Rs 200 session, balance ends at 65, txns keyed on sessionId', async () => {
    const { default: supertest } = await import('supertest');
    const restaurant = await seedGrowthRestaurantBill();
    const rid = restaurant._id;

    // Seed a dine-in table
    const table = await Table3.create({
      restaurantId: rid,
      tableType: 'dine_in',
      tableNumber: 1,
      label: 'T1',
      isActive: true,
      qrToken: `t1_${Date.now()}`,
    });

    // Seed open session with customerPhone so loyalty resolves
    const session = await TableSession3.create({
      restaurantId: rid,
      tableId: table._id,
      startedAt: new Date(),
      lastActivityAt: new Date(),
      customerPhone: '9876543210',
    });

    // Seed a dine-in order belonging to this session (total Rs 200)
    await Order3.create({
      restaurantId: rid,
      tableId: table._id,
      sessionId: session._id,
      orderType: 'dine_in',
      tableType: 'dine_in',
      status: 'received',
      customerPhone: '9876543210',
      items: [{ name: 'Pasta', price: 100, quantity: 2, originalPrice: 100 }],
      subtotal: 200,
      total: 200,
      charges: [],
    });

    // Seed customer with 100 pts
    const customer = await Customer3.create({
      restaurantId: rid,
      phone: '9876543210',
      name: 'Test Customer',
      loyaltyPoints: 100,
    });

    const res = await supertest(app3)
      .post(`/test/${rid}/tables/${table._id}/bill/done`)
      .send({ paymentMethod: 'cash', loyaltyRedeemPoints: 50 });

    assert.equal(
      res.status,
      200,
      `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`,
    );

    // Session should be closed
    const savedSession = await TableSession3.findById(session._id).lean();
    assert.ok(savedSession.endedAt, 'session should be closed (endedAt set)');
    assert.equal(savedSession.payment?.status, 'paid', 'session payment should be paid');

    // grandTotal: Rs 200 - Rs 50 (redeem) = Rs 150
    assert.equal(
      savedSession.payment?.amount,
      150,
      `session payment.amount should be 150, got ${savedSession.payment?.amount}`,
    );

    // Customer balance: 100 - 50 (redeem) + floor(150/100*10)=15 = 65
    const savedCustomer = await Customer3.findById(customer._id).lean();
    assert.equal(
      savedCustomer.loyaltyPoints,
      65,
      `customer balance should be 65, got ${savedCustomer.loyaltyPoints}`,
    );

    // Two transactions
    const txns = await LoyaltyTransaction3.find({ restaurantId: rid, customerId: customer._id }).lean();
    assert.equal(txns.length, 2, `expected 2 txns, got ${txns.length}`);

    const redeemTxn = txns.find((t) => t.type === 'redeem');
    assert.ok(redeemTxn, 'redeem txn must exist');
    assert.equal(redeemTxn.points, -50, 'redeem txn should be -50');

    const earnTxn = txns.find((t) => t.type === 'earn');
    assert.ok(earnTxn, 'earn txn must exist');
    assert.equal(earnTxn.points, 15, 'earn should be 15 pts on Rs 150 net');

    // Earn txn must be keyed on sessionId (not orderId) for dine-in
    assert.ok(
      earnTxn.sessionId?.toString() === session._id.toString(),
      `earn txn sessionId should be ${session._id}, got ${earnTxn.sessionId}`,
    );
  });
});
