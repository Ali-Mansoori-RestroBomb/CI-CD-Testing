/**
 * A discount applied to a dine-in table while the shop was OFFLINE, replayed.
 *
 * Online a staffer POSTs /tables/:id/discount, which writes the discount to the SESSION
 * before the settle is ever sent. During an outage the hub serves reads and the op-log,
 * not session writes, so that endpoint cannot be reached: the discount instead travels
 * inside the bill_done op and lands in markBillDone at replay.
 *
 * That whole branch had no server test. The client test proves the discount is SENT; this
 * one proves it is APPLIED — which is the half the customer's money depends on.
 *
 * Every expected figure below is hand-computed from the documented arithmetic, never read
 * back from the implementation:
 *   rounds ₹100 + ₹300 = ₹400 subtotal, gstRatePercent 0.
 *   10%            → ₹40 off → ₹360
 *   10% up to ₹20  → ₹40 capped to ₹20 → ₹380
 *   flat ₹50       → ₹350
 *
 * Run:
 *   cd server && node --test --test-timeout=60000 src/controllers/offlineSettleDiscount.test.js
 */
import { describe, test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('offlineSettleDiscount (markBillDone, discount arriving in the settle)', () => {
  let mongoServer, app, Restaurant, Table, TableSession, Order;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Order = (await import('../models/Order.js')).default;
    await Order.init();

    const { markBillDone } = await import('./table.controller.js');

    app = express();
    app.use(express.json());
    app.post('/test/:restaurantId/tables/:tableId/bill-done', (req, _res, next) => {
      req.user = {
        id: new mongoose.Types.ObjectId().toString(),
        name: 'Captain', role: 'owner', restaurantId: req.params.restaurantId,
      };
      next();
    }, markBillDone);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}), Table.deleteMany({}),
      TableSession.deleteMany({}), Order.deleteMany({}),
    ]);
  });

  /**
   * A table mid-outage: two rounds punched, and — unlike the online path — a session
   * carrying NO manualDiscount, because /tables/:id/discount was never reachable.
   */
  async function seed({ sessionDiscount } = {}) {
    const restaurant = await Restaurant.create({
      name: 'Outage Kitchen',
      slug: 'outage-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'dine_in',
      owner: { name: 'Owner', email: 'o-' + Math.random().toString(36).slice(2) + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { gstRatePercent: 0 },
    });
    const table = await Table.create({
      restaurantId: restaurant._id, tableNumber: 7,
      qrToken: 'qr-' + Math.random().toString(36).slice(2),
    });
    const session = await TableSession.create({
      restaurantId: restaurant._id, tableId: table._id, startedAt: new Date(),
      ...(sessionDiscount ? { manualDiscount: sessionDiscount } : {}),
    });
    const mkOrder = (price) => Order.create({
      restaurantId: restaurant._id, tableId: table._id, sessionId: session._id,
      orderType: 'dine_in', status: 'served',
      items: [{ name: 'Item', price, quantity: 1 }], subtotal: price, total: price,
    });
    return { restaurant, table, session, a: await mkOrder(100), b: await mkOrder(300) };
  }

  const settle = async (restaurant, table, body) => {
    const { default: supertest } = await import('supertest');
    return supertest(app)
      .post(`/test/${restaurant._id}/tables/${table._id}/bill-done`)
      .send({ paymentMethod: 'cash', ...body });
  };

  /** What the customer actually paid: the rounds' net totals, which the settle rewrites. */
  const billed = async (a, b) => {
    const [x, y] = await Promise.all([Order.findById(a._id).lean(), Order.findById(b._id).lean()]);
    return (x.total || 0) + (y.total || 0);
  };

  test('a percentage discount sent with the settle is applied — not ignored', async () => {
    // The failure this prevents: the captain applies 10% at the till during an outage,
    // the tablet shows ₹360, and the replayed bill charges the full ₹400.
    const { restaurant, table, a, b } = await seed();

    const res = await settle(restaurant, table, {
      manualDiscount: { name: '10% off', type: 'percent', value: 10 },
    });

    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
    assert.equal(await billed(a, b), 360, '₹400 less 10% is ₹360');
  });

  test('a capped percentage bills the CAP, not the uncapped percentage', async () => {
    // "10% up to ₹20" on a ₹400 bill is ₹20 off, not ₹40. TableSession's schema had no
    // maxAmount field, so Mongoose dropped the cap on save without a word and the shop
    // gave away double. computeSessionBill has always honoured the cap — it simply never
    // saw one on a session.
    const { restaurant, table, a, b } = await seed();

    const res = await settle(restaurant, table, {
      manualDiscount: { name: '10% up to 20', type: 'percent', value: 10, maxAmount: 20 },
    });

    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
    assert.equal(await billed(a, b), 380, '₹40 capped at ₹20 leaves ₹380');
  });

  test('the cap survives on the session, so a reprint bills the same figure', async () => {
    const { restaurant, table, session } = await seed();

    await settle(restaurant, table, {
      manualDiscount: { name: '10% up to 20', type: 'percent', value: 10, maxAmount: 20 },
    });

    const saved = await TableSession.findById(session._id).lean();
    assert.equal(saved.manualDiscount.maxAmount, 20, 'a stripped cap re-bills at 10% uncapped');
    assert.equal(saved.manualDiscount.discountType, 'percentage', "'percent' is normalised to the stored enum");
    assert.equal(saved.manualDiscount.presetName, '10% up to 20', 'the label the bill prints');
  });

  test('a flat discount maps to the stored enum and bills its own value', async () => {
    const { restaurant, table, a, b } = await seed();

    const res = await settle(restaurant, table, {
      manualDiscount: { name: 'Staff', type: 'flat', value: 50 },
    });

    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
    assert.equal(await billed(a, b), 350, '₹400 less ₹50');
  });

  test('a malformed discount is REFUSED, never silently billed at full price', async () => {
    // Silently ignoring it charges the customer the full amount seconds after a staffer
    // watched a discount go on at the till, with nothing anywhere saying why.
    const { restaurant, table, a, b } = await seed();

    for (const bad of [
      { name: 'x', type: 'nonsense', value: 10 },
      { name: 'x', type: 'percent', value: 150 },
      { name: 'x', type: 'percent', value: -5 },
      { name: 'x', type: 'percent', value: 10, maxAmount: -1 },
      { name: 'x', type: 'flat' },
    ]) {
      const res = await settle(restaurant, table, { manualDiscount: bad });
      assert.equal(res.status, 400, `${JSON.stringify(bad)} must be refused, got ${res.status}`);
    }
    assert.equal(await billed(a, b), 400, 'a refused settle must not have billed anything');
  });

  test('an offer and a settle-borne discount together are refused — one discount per bill', async () => {
    const { restaurant, table } = await seed();

    const res = await settle(restaurant, table, {
      offerCode: 'LUNCH', manualDiscount: { name: '10% off', type: 'percent', value: 10 },
    });

    assert.equal(res.status, 400);
    assert.match(res.body.error, /Only one discount/);
  });

  test('online is untouched: no discount in the body leaves the session’s own in force', async () => {
    // The dashboard never sends manualDiscount when online — the session already holds
    // it. This branch must stay inert on that path.
    const { restaurant, table, a, b } = await seed({
      sessionDiscount: { presetName: '10% off', discountType: 'percentage', value: 10 },
    });

    const res = await settle(restaurant, table, {});

    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
    assert.equal(await billed(a, b), 360, "the session's own 10% still applies");
  });
});
