/**
 * manualOrderOffer.test.js
 *
 * TDD: verify offerId wiring inside createManualOrder + settleCounterOrder.
 *
 * Fixtures: restaurant + menu item (Rs 200) + a percentage offer (20%).
 *
 * Cases:
 *   1. createManualOrder with offerId → appliedOffer.discountAmount=80,
 *      order.total reflects -80, Offer.usageCount incremented to 1.
 *   2. createManualOrder with offerId AND manualDiscount → 400, no order.
 *   3. settleCounterOrder on an unpaid counter order + offerId → applies
 *      appliedOffer + settles; payment.amount drops by 80.
 *   4. Invalid offerId → 400, no order created / not settled.
 */
import { describe, test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// ---------------------------------------------------------------------------
// Suite 1: createManualOrder offer
// ---------------------------------------------------------------------------
describe('manualOrderOffer (createManualOrder)', () => {
  let mongoServer, app;
  let Restaurant, Order, Offer, MenuItem;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    Offer = (await import('../models/Offer.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;

    await Order.init();
    await MenuItem.init();

    const { createManualOrder } = await import('./order.controller.js');

    app = express();
    app.use(express.json());
    app.post(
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

  async function seedRestaurant() {
    return Restaurant.create({
      name: 'Offer Test Cafe',
      slug: 'offer-test-cafe-' + Date.now(),
      owner: {
        name: 'Owner',
        email: `owner-offer-${Date.now()}@test.com`,
        phone: '9000000010',
        passwordHash: 'hash',
      },
      plan: { tier: 'growth', isActive: true },
      settings: {
        gstRatePercent: 0,
        printerType: 'none',
      },
    });
  }

  async function seedMenuItem(restaurantId, { price = 200 } = {}) {
    return MenuItem.create({
      restaurantId,
      category: 'Food',
      name: 'Burger',
      price,
      isAvailable: true,
      availabilityMode: 'manual',
    });
  }

  async function seedOffer(restaurantId, { type = 'percentage', value = 20 } = {}) {
    const now = new Date();
    const past = new Date(now.getTime() - 1000 * 60 * 60);
    const future = new Date(now.getTime() + 1000 * 60 * 60 * 24);
    return Offer.create({
      restaurantId,
      label: 'Test Offer 20%',
      type,
      value,
      isActive: true,
      startAt: past,
      endAt: future,
      usageCount: 0,
    });
  }

  // ---------------------------------------------------------------------------
  // Case 1: createManualOrder with valid offerId
  //   - 2 items at Rs 200 each → subtotal = 400
  //   - 20% offer → discountAmount = 80
  //   - total should reflect -80 → 320
  //   - Offer.usageCount should be 1
  // ---------------------------------------------------------------------------
  test('createManualOrder with offerId: appliedOffer.discountAmount=80, total -80, usageCount=1', async () => {
    const { default: supertest } = await import('supertest');
    const restaurant = await seedRestaurant();
    const item = await seedMenuItem(restaurant._id, { price: 200 });
    const offer = await seedOffer(restaurant._id);

    const res = await supertest(app)
      .post(`/manual/${restaurant._id}/orders`)
      .send({
        orderType: 'counter',
        items: [{ menuItemId: item._id.toString(), quantity: 2, price: 200 }],
        offerId: offer._id.toString(),
      });

    assert.equal(
      res.status,
      201,
      `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`,
    );

    const savedOrder = await Order.findOne({ restaurantId: restaurant._id }).lean();
    assert.ok(savedOrder, 'order should have been created');

    // appliedOffer should be set
    assert.ok(savedOrder.appliedOffer, 'order.appliedOffer should be set');
    assert.equal(
      savedOrder.appliedOffer.discountAmount,
      80,
      `appliedOffer.discountAmount should be 80 (20% of 400), got ${savedOrder.appliedOffer.discountAmount}`,
    );

    // total should reflect the discount (400 - 80 = 320)
    assert.equal(
      savedOrder.total,
      320,
      `order.total should be 320 (400 - 80 offer), got ${savedOrder.total}`,
    );

    // Offer.usageCount should be 1
    const savedOffer = await Offer.findById(offer._id).lean();
    assert.equal(
      savedOffer.usageCount,
      1,
      `Offer.usageCount should be 1, got ${savedOffer.usageCount}`,
    );
  });

  // ---------------------------------------------------------------------------
  // Case 1b: combo offer punched with 4 complete sets in one order
  //   (9 Teas ORD-1421 repro: 4× toast @70 + 4× chai @15, combo @49)
  //   - subtotal = 340; per-set discount = 85 − 49 = 36; 4 sets → 144
  //   - total = 340 − 144 = 196
  // ---------------------------------------------------------------------------
  test('createManualOrder with combo offerId × 4 sets: discount 144, total 196', async () => {
    const { default: supertest } = await import('supertest');
    const restaurant = await seedRestaurant();
    const toast = await seedMenuItem(restaurant._id, { price: 70 });
    const chai = await seedMenuItem(restaurant._id, { price: 15 });
    const offer = await Offer.create({
      restaurantId: restaurant._id,
      label: 'Toast + Chai @ 49',
      type: 'combo',
      comboItems: [
        { itemId: toast._id, qty: 1, name: 'Toast' },
        { itemId: chai._id, qty: 1, name: 'Chai' },
      ],
      comboPrice: 49,
      isActive: true,
      startAt: new Date(Date.now() - 1000 * 60 * 60),
      endAt: new Date(Date.now() + 1000 * 60 * 60 * 24),
      usageCount: 0,
    });

    const res = await supertest(app)
      .post(`/manual/${restaurant._id}/orders`)
      .send({
        orderType: 'counter',
        items: [
          { menuItemId: toast._id.toString(), quantity: 4, price: 70 },
          { menuItemId: chai._id.toString(), quantity: 4, price: 15 },
        ],
        offerId: offer._id.toString(),
      });

    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);

    const savedOrder = await Order.findOne({ restaurantId: restaurant._id }).lean();
    assert.ok(savedOrder, 'order should have been created');
    assert.equal(
      savedOrder.appliedOffer?.discountAmount,
      144,
      `appliedOffer.discountAmount should be 144 (36 × 4 sets), got ${savedOrder.appliedOffer?.discountAmount}`,
    );
    assert.equal(
      savedOrder.total,
      196,
      `order.total should be 196 (340 − 144), got ${savedOrder.total}`,
    );
  });

  // ---------------------------------------------------------------------------
  // Case 2: createManualOrder with offerId AND manualDiscount → 400, no order
  // ---------------------------------------------------------------------------
  test('createManualOrder with offerId + manualDiscount: 400, no order created', async () => {
    const { default: supertest } = await import('supertest');
    const restaurant = await seedRestaurant();
    const item = await seedMenuItem(restaurant._id, { price: 200 });
    const offer = await seedOffer(restaurant._id);

    const res = await supertest(app)
      .post(`/manual/${restaurant._id}/orders`)
      .send({
        orderType: 'counter',
        items: [{ menuItemId: item._id.toString(), quantity: 2, price: 200 }],
        offerId: offer._id.toString(),
        manualDiscount: { name: 'Staff discount', type: 'fixed', value: 50 },
      });

    assert.equal(
      res.status,
      400,
      `expected 400, got ${res.status}: ${JSON.stringify(res.body)}`,
    );
    assert.ok(res.body?.error, 'error message should be present');

    const orderCount = await Order.countDocuments({ restaurantId: restaurant._id });
    assert.equal(orderCount, 0, 'no order should have been created');
  });

  // ---------------------------------------------------------------------------
  // Case 4a: invalid offerId → 400, no order created
  // ---------------------------------------------------------------------------
  test('createManualOrder with invalid offerId: 400, no order created', async () => {
    const { default: supertest } = await import('supertest');
    const restaurant = await seedRestaurant();
    const item = await seedMenuItem(restaurant._id, { price: 200 });

    const fakeId = new mongoose.Types.ObjectId().toString();

    const res = await supertest(app)
      .post(`/manual/${restaurant._id}/orders`)
      .send({
        orderType: 'counter',
        items: [{ menuItemId: item._id.toString(), quantity: 2, price: 200 }],
        offerId: fakeId,
      });

    assert.equal(
      res.status,
      400,
      `expected 400, got ${res.status}: ${JSON.stringify(res.body)}`,
    );
    assert.ok(res.body?.error, 'error message should be present');

    const orderCount = await Order.countDocuments({ restaurantId: restaurant._id });
    assert.equal(orderCount, 0, 'no order should have been created with invalid offerId');
  });

  // ---------------------------------------------------------------------------
  // Default-preserving: no offerId → order created unchanged
  // ---------------------------------------------------------------------------
  test('createManualOrder without offerId: order created with no appliedOffer', async () => {
    const { default: supertest } = await import('supertest');
    const restaurant = await seedRestaurant();
    const item = await seedMenuItem(restaurant._id, { price: 200 });

    const res = await supertest(app)
      .post(`/manual/${restaurant._id}/orders`)
      .send({
        orderType: 'counter',
        items: [{ menuItemId: item._id.toString(), quantity: 2, price: 200 }],
      });

    assert.equal(
      res.status,
      201,
      `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`,
    );

    const savedOrder = await Order.findOne({ restaurantId: restaurant._id }).lean();
    assert.ok(savedOrder, 'order should have been created');
    assert.ok(!savedOrder.appliedOffer?.offerId, 'order.appliedOffer.offerId should not be set when no offerId provided');
    assert.equal(savedOrder.total, 400, `order.total should be 400 (no discount), got ${savedOrder.total}`);
  });
});

// =============================================================================
// Suite 2: settleCounterOrder offer
// =============================================================================
describe('manualOrderOffer (settleCounterOrder)', () => {
  let mongoServer2, app2;
  let Restaurant2, Order2, Offer2, MenuItem2;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer2 = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    // Suite 1's after() already disconnected. node:test runs describe blocks sequentially.
    await mongoose.connect(mongoServer2.getUri());

    Restaurant2 = (await import('../models/Restaurant.js')).default;
    Order2 = (await import('../models/Order.js')).default;
    Offer2 = (await import('../models/Offer.js')).default;
    MenuItem2 = (await import('../models/MenuItem.js')).default;

    await Order2.init();
    await MenuItem2.init();

    const { settleCounterOrder } = await import('./order.controller.js');

    app2 = express();
    app2.use(express.json());
    app2.post(
      '/settle/:restaurantId/orders/:orderId/settle',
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
    await mongoServer2.stop();
  });

  beforeEach(async () => {
    for (const coll of Object.values(mongoose.connection.collections)) {
      await coll.deleteMany({});
    }
  });

  async function seedRestaurant2() {
    return Restaurant2.create({
      name: 'Settle Offer Cafe',
      slug: 'settle-offer-cafe-' + Date.now(),
      owner: {
        name: 'Owner',
        email: `owner-settle-${Date.now()}@test.com`,
        phone: '9000000020',
        passwordHash: 'hash',
      },
      plan: { tier: 'growth', isActive: true },
      settings: {
        gstRatePercent: 0,
        printerType: 'none',
      },
    });
  }

  async function seedOffer2(restaurantId, { type = 'percentage', value = 20 } = {}) {
    const now = new Date();
    const past = new Date(now.getTime() - 1000 * 60 * 60);
    const future = new Date(now.getTime() + 1000 * 60 * 60 * 24);
    return Offer2.create({
      restaurantId,
      label: 'Settle Offer 20%',
      type,
      value,
      isActive: true,
      startAt: past,
      endAt: future,
      usageCount: 0,
    });
  }

  async function seedCounterOrder(restaurantId, { subtotal = 400 } = {}) {
    return Order2.create({
      restaurantId,
      orderType: 'counter',
      tableType: 'counter',
      status: 'received',
      items: [
        {
          name: 'Burger',
          price: 200,
          quantity: 2,
          originalPrice: 200,
        },
      ],
      subtotal,
      total: subtotal,
      charges: [],
    });
  }

  // ---------------------------------------------------------------------------
  // Case 3: settleCounterOrder with offerId → applies offer + settles
  //   - subtotal = 400, 20% offer → discountAmount = 80
  //   - payment.amount should be 320 (400 - 80)
  // ---------------------------------------------------------------------------
  test('settleCounterOrder with offerId: applies offer, payment.amount drops by 80', async () => {
    const { default: supertest } = await import('supertest');
    const restaurant = await seedRestaurant2();
    const offer = await seedOffer2(restaurant._id);
    const order = await seedCounterOrder(restaurant._id, { subtotal: 400 });

    const res = await supertest(app2)
      .post(`/settle/${restaurant._id}/orders/${order._id}/settle`)
      .send({ paymentMethod: 'cash', offerId: offer._id.toString() });

    assert.equal(
      res.status,
      200,
      `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`,
    );

    const savedOrder = await Order2.findById(order._id).lean();
    assert.equal(savedOrder.payment?.status, 'paid', 'order should be paid');

    // payment.amount should be 400 - 80 = 320
    assert.equal(
      savedOrder.payment?.amount,
      320,
      `payment.amount should be 320 (400 - 80 offer), got ${savedOrder.payment?.amount}`,
    );

    // appliedOffer should be stored
    assert.ok(savedOrder.appliedOffer, 'order.appliedOffer should be set');
    assert.equal(
      savedOrder.appliedOffer.discountAmount,
      80,
      `appliedOffer.discountAmount should be 80, got ${savedOrder.appliedOffer.discountAmount}`,
    );

    // usageCount bumped
    const savedOffer = await Offer2.findById(offer._id).lean();
    assert.equal(savedOffer.usageCount, 1, `Offer.usageCount should be 1, got ${savedOffer.usageCount}`);
  });

  // ---------------------------------------------------------------------------
  // Case 4b: settleCounterOrder with invalid offerId → 400, order stays unpaid
  // ---------------------------------------------------------------------------
  test('settleCounterOrder with invalid offerId: 400, order stays unpaid', async () => {
    const { default: supertest } = await import('supertest');
    const restaurant = await seedRestaurant2();
    const order = await seedCounterOrder(restaurant._id);

    const fakeId = new mongoose.Types.ObjectId().toString();

    const res = await supertest(app2)
      .post(`/settle/${restaurant._id}/orders/${order._id}/settle`)
      .send({ paymentMethod: 'cash', offerId: fakeId });

    assert.equal(
      res.status,
      400,
      `expected 400, got ${res.status}: ${JSON.stringify(res.body)}`,
    );
    assert.ok(res.body?.error, 'error message should be present');

    const savedOrder = await Order2.findById(order._id).lean();
    assert.notEqual(savedOrder.payment?.status, 'paid', 'order must NOT be paid after rejected offerId');
  });

  // ---------------------------------------------------------------------------
  // settleCounterOrder with offerId AND manualDiscount → 400, order stays unpaid
  // ---------------------------------------------------------------------------
  test('settleCounterOrder with offerId + manualDiscount: 400, order stays unpaid', async () => {
    const { default: supertest } = await import('supertest');
    const restaurant = await seedRestaurant2();
    const offer = await seedOffer2(restaurant._id);
    const order = await seedCounterOrder(restaurant._id);

    const res = await supertest(app2)
      .post(`/settle/${restaurant._id}/orders/${order._id}/settle`)
      .send({
        paymentMethod: 'cash',
        offerId: offer._id.toString(),
        manualDiscount: { name: 'Staff', type: 'fixed', value: 30 },
      });

    assert.equal(
      res.status,
      400,
      `expected 400, got ${res.status}: ${JSON.stringify(res.body)}`,
    );
    assert.ok(res.body?.error, 'error message should be present');

    const savedOrder = await Order2.findById(order._id).lean();
    assert.notEqual(savedOrder.payment?.status, 'paid', 'order must NOT be paid when mutual exclusivity guard fires');
  });

  // ---------------------------------------------------------------------------
  // Voided items must NOT count toward offer eligibility at settle
  // ---------------------------------------------------------------------------
  test('settleCounterOrder combo offer with a voided component: 400, not eligible', async () => {
    const { default: supertest } = await import('supertest');
    const restaurant = await seedRestaurant2();
    const burgerId = new mongoose.Types.ObjectId();
    const pizzaId = new mongoose.Types.ObjectId();
    const offer = await Offer2.create({
      restaurantId: restaurant._id,
      label: 'Burger + Pizza @ 400',
      type: 'combo',
      comboItems: [
        { itemId: burgerId, qty: 1, name: 'Burger' },
        { itemId: pizzaId, qty: 1, name: 'Pizza' },
      ],
      comboPrice: 400,
      isActive: true,
      startAt: new Date(Date.now() - 1000 * 60 * 60),
      endAt: new Date(Date.now() + 1000 * 60 * 60 * 24),
      usageCount: 0,
    });
    // Pizza line was voided — only the burger is payable.
    const order = await Order2.create({
      restaurantId: restaurant._id,
      orderType: 'counter',
      tableType: 'counter',
      status: 'received',
      items: [
        { menuItemId: burgerId, name: 'Burger', price: 200, quantity: 1 },
        { menuItemId: pizzaId, name: 'Pizza', price: 300, quantity: 1, billAdjustment: { voided: true, reason: 'cancelled' } },
      ],
      subtotal: 200,
      total: 200,
      charges: [],
    });

    const res = await supertest(app2)
      .post(`/settle/${restaurant._id}/orders/${order._id}/settle`)
      .send({ paymentMethod: 'cash', offerId: offer._id.toString() });

    assert.equal(
      res.status,
      400,
      `combo with voided component must be rejected; got ${res.status}: ${JSON.stringify(res.body)}`,
    );
    const savedOrder = await Order2.findById(order._id).lean();
    assert.notEqual(savedOrder.payment?.status, 'paid', 'order must NOT be paid');
  });

  test('settleCounterOrder itemIds-scoped offer ignores voided items in its base', async () => {
    const { default: supertest } = await import('supertest');
    const restaurant = await seedRestaurant2();
    const burgerId = new mongoose.Types.ObjectId();
    const pizzaId = new mongoose.Types.ObjectId();
    // 50% off pizzas only
    const offer = await Offer2.create({
      restaurantId: restaurant._id,
      label: 'Half-price pizza',
      type: 'percentage',
      value: 50,
      itemIds: [pizzaId],
      isActive: true,
      startAt: new Date(Date.now() - 1000 * 60 * 60),
      endAt: new Date(Date.now() + 1000 * 60 * 60 * 24),
      usageCount: 0,
    });
    const order = await Order2.create({
      restaurantId: restaurant._id,
      orderType: 'counter',
      tableType: 'counter',
      status: 'received',
      items: [
        { menuItemId: burgerId, name: 'Burger', price: 200, quantity: 1 },
        // Two pizzas punched, one voided — only ₹300 of pizza is payable.
        { menuItemId: pizzaId, name: 'Pizza', price: 300, quantity: 1 },
        { menuItemId: pizzaId, name: 'Pizza', price: 300, quantity: 1, billAdjustment: { voided: true, reason: 'cancelled' } },
      ],
      subtotal: 500,
      total: 500,
      charges: [],
    });

    const res = await supertest(app2)
      .post(`/settle/${restaurant._id}/orders/${order._id}/settle`)
      .send({ paymentMethod: 'cash', offerId: offer._id.toString() });

    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
    const savedOrder = await Order2.findById(order._id).lean();
    // 50% of the ONE live pizza (₹300) = ₹150 — not ₹300 for both.
    assert.equal(
      savedOrder.appliedOffer?.discountAmount,
      150,
      `discount must be 150 (50% of the non-voided pizza), got ${savedOrder.appliedOffer?.discountAmount}`,
    );
    assert.equal(savedOrder.total, 350, `total should be 350 (500 − 150), got ${savedOrder.total}`);
  });
});
