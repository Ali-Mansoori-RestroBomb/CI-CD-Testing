/**
 * markBillDone offer integration test
 *
 * Verifies that POST /tables/:tableId/bill-done with { offerId } applies the
 * resolved offer discount EXACTLY ONCE via the session-level manualDiscount
 * (replacedOffer:true) mechanism so computeSessionBill subtracts it once,
 * session-wide — not once per order.
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *   node --test --test-timeout=60000 src/controllers/markBillDoneOffer.test.js
 */

import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('markBillDone offer path', () => {
  let mongoServer, app;
  let Restaurant, Table, TableSession, Order, Offer, OfferRedemption;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    process.env.JWT_SECRET = 'testsecretatleast32charslongenough!!';
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Order = (await import('../models/Order.js')).default;
    Offer = (await import('../models/Offer.js')).default;
    OfferRedemption = (await import('../models/OfferRedemption.js')).default;

    const { markBillDone } = await import('./table.controller.js');

    await Order.init();

    app = express();
    app.use(express.json());

    const testOwnerId = new mongoose.Types.ObjectId().toString();

    function stubAuth(req, _res, next) {
      req.user = {
        id: testOwnerId,
        role: 'owner',
        restaurantId: req.params.restaurantId,
      };
      next();
    }

    // Mount a minimal IO stub so markBillDone doesn't crash on socket emit
    app.use((req, _res, next) => {
      req.app.set('io', null);
      next();
    });

    app.post(
      '/test/:restaurantId/tables/:tableId/bill-done',
      stubAuth,
      markBillDone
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
      Offer.deleteMany({}),
      OfferRedemption.deleteMany({}),
    ]);
  });

  /**
   * Seed: restaurant + table + open session + 2 orders (₹200 + ₹100 = ₹300 subtotal)
   * + a valid 20% off offer (resolves to ₹60 discount).
   */
  async function seed() {
    const restaurant = await Restaurant.create({
      name: 'Offer Test Cafe',
      slug: 'offer-test-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'dinein',
      owner: {
        name: 'Owner',
        email: 'owner-' + Math.random().toString(36).slice(2) + '@x.com',
        phone: '9000000000',
        passwordHash: 'h',
      },
      plan: { tier: 'growth', isActive: true },
      settings: { gstRatePercent: 0 },
    });
    const table = await Table.create({
      restaurantId: restaurant._id,
      tableNumber: 1,
      qrToken: 'qr-' + Math.random().toString(36).slice(2),
    });
    const session = await TableSession.create({
      restaurantId: restaurant._id,
      tableId: table._id,
      startedAt: new Date(),
    });
    // Order 1: ₹200  (use swiggy + unique id to avoid sparse-unique index conflict)
    const order1 = await Order.create({
      restaurantId: restaurant._id,
      tableId: table._id,
      sessionId: session._id,
      orderType: 'dine_in',
      status: 'served',
      items: [{ name: 'Biryani', price: 200, quantity: 1 }],
      subtotal: 200,
      total: 200,
      externalVendor: 'swiggy',
      externalOrderId: 'offer-o1-' + Date.now() + Math.random().toString(36).slice(2),
    });
    // Order 2: ₹100
    const order2 = await Order.create({
      restaurantId: restaurant._id,
      tableId: table._id,
      sessionId: session._id,
      orderType: 'dine_in',
      status: 'served',
      items: [{ name: 'Lassi', price: 100, quantity: 1 }],
      subtotal: 100,
      total: 100,
      externalVendor: 'swiggy',
      externalOrderId: 'offer-o2-' + Date.now() + Math.random().toString(36).slice(2),
    });

    // Offer: 20% off, no minimum, no item restriction, no usage cap
    const now = new Date();
    const offer = await Offer.create({
      restaurantId: restaurant._id,
      label: 'Tuesday20',
      type: 'percentage',
      value: 20,
      isActive: true,
      startAt: new Date(now.getTime() - 1000),
      endAt: new Date(now.getTime() + 86400000),
      usageCount: 0,
    });

    return { restaurant, table, session, order1, order2, offer };
  }

  test('offerId on 2-order session → discount applied EXACTLY ONCE (subtotal 300, discount 60, grandTotal 240)', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table, offer } = await seed();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/tables/${table._id}/bill-done`)
      .send({ paymentMethod: 'cash', offerId: String(offer._id) });

    assert.equal(
      res.status,
      200,
      `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`
    );

    // The closed session should have manualDiscount with replacedOffer:true
    const closedSession = await TableSession.findOne({ tableId: table._id }).lean();
    assert.ok(closedSession, 'session should exist');
    assert.ok(closedSession.manualDiscount, 'session.manualDiscount should be set');
    assert.equal(closedSession.manualDiscount.replacedOffer, true, 'replacedOffer should be true');
    // The schema persists 'discountType' (not 'type'); computeSessionBill reads discountType || type
    assert.equal(closedSession.manualDiscount.discountType, 'fixed', 'discountType should be fixed');
    assert.equal(closedSession.manualDiscount.value, 60, 'discount value should be 60 (20% of 300)');

    // Bill math: subtotal 300, discount 60, grandTotal 240 — NOT 300 - 120 (double count)
    // The response returns grandTotal in the top-level field.
    assert.equal(
      res.body.grandTotal,
      240,
      `grandTotal should be 240 (300 - 60), got ${res.body.grandTotal}`
    );
  });

  test('Offer.usageCount bumped by 1 after settle', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table, offer } = await seed();

    await supertest(app)
      .post(`/test/${restaurant._id}/tables/${table._id}/bill-done`)
      .send({ paymentMethod: 'cash', offerId: String(offer._id) });

    // Give the best-effort async a moment
    await new Promise((r) => setTimeout(r, 100));

    const updated = await Offer.findById(offer._id).lean();
    assert.equal(updated.usageCount, 1, `usageCount should be 1, got ${updated.usageCount}`);
  });

  test('OfferRedemption written with source=session', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table, offer } = await seed();

    await supertest(app)
      .post(`/test/${restaurant._id}/tables/${table._id}/bill-done`)
      .send({ paymentMethod: 'cash', offerId: String(offer._id) });

    await new Promise((r) => setTimeout(r, 100));

    const redemptions = await OfferRedemption.find({
      restaurantId: restaurant._id,
      offerId: offer._id,
    }).lean();
    assert.equal(redemptions.length, 1, 'exactly one OfferRedemption should be written');
    assert.equal(redemptions[0].source, 'session', 'source should be session');
    assert.equal(redemptions[0].discountAmount, 60, 'discountAmount should be 60');
  });

  test('OfferRedemption written with sessionId matching the closed session', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table, session, offer } = await seed();

    await supertest(app)
      .post(`/test/${restaurant._id}/tables/${table._id}/bill-done`)
      .send({ paymentMethod: 'cash', offerId: String(offer._id) });

    await new Promise((r) => setTimeout(r, 100));

    const redemption = await OfferRedemption.findOne({
      restaurantId: restaurant._id,
      offerId: offer._id,
    }).lean();
    assert.ok(redemption, 'OfferRedemption should exist');
    assert.equal(redemption.source, 'session', 'source should be session');
    assert.ok(redemption.sessionId, 'sessionId should be set on redemption');
    assert.equal(
      String(redemption.sessionId),
      String(session._id),
      'sessionId should match the closed session _id'
    );
  });

  test('offerId + manualDiscount together → 400 (mutual exclusivity)', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table, offer } = await seed();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/tables/${table._id}/bill-done`)
      .send({
        paymentMethod: 'cash',
        offerId: String(offer._id),
        manualDiscount: { type: 'fixed', value: 50 },
      });

    assert.equal(
      res.status,
      400,
      `expected 400 for mutual exclusivity, got ${res.status}: ${JSON.stringify(res.body)}`
    );
    assert.ok(res.body.error, 'error message should be present');
  });

  test('combo offer at settle: voided component does NOT count → 400', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table, session, order2 } = await seed();

    const Order = mongoose.model('Order');
    const Offer = mongoose.model('Offer');
    const biryaniId = new mongoose.Types.ObjectId();
    const lassiId = new mongoose.Types.ObjectId();
    // Stamp menuItemIds (seed() items have none) and VOID the Lassi line.
    const biryaniOrder = await Order.findOne({ sessionId: session._id, 'items.0.name': 'Biryani' });
    await Order.updateOne(
      { _id: biryaniOrder._id },
      { $set: { 'items.0.menuItemId': biryaniId } },
    );
    await Order.updateOne(
      { _id: order2._id },
      {
        $set: {
          'items.0.menuItemId': lassiId,
          'items.0.billAdjustment': { voided: true, reason: 'cancelled' },
        },
      },
    );
    // Combo requires Biryani + Lassi — Lassi is voided, so it must not qualify.
    const comboOffer = await Offer.create({
      restaurantId: restaurant._id,
      label: 'Biryani + Lassi @ 250',
      type: 'combo',
      comboItems: [
        { itemId: biryaniId, qty: 1, name: 'Biryani' },
        { itemId: lassiId, qty: 1, name: 'Lassi' },
      ],
      comboPrice: 250,
      isActive: true,
      startAt: new Date(Date.now() - 1000),
      endAt: new Date(Date.now() + 86400000),
      usageCount: 0,
    });

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/tables/${table._id}/bill-done`)
      .send({ paymentMethod: 'cash', offerId: String(comboOffer._id) });

    assert.equal(
      res.status,
      400,
      `combo with voided component must be rejected at session settle; got ${res.status}: ${JSON.stringify(res.body)}`,
    );
  });

  test('no offer → bill unchanged (grandTotal = subtotal = 300)', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table } = await seed();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/tables/${table._id}/bill-done`)
      .send({ paymentMethod: 'cash' });

    assert.equal(
      res.status,
      200,
      `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`
    );
    // When no offer, grandTotal should equal raw subtotal (300), no discount applied.
    assert.equal(
      res.body.grandTotal,
      300,
      `grandTotal should be 300 (no discount), got ${res.body.grandTotal}`
    );
  });
});
