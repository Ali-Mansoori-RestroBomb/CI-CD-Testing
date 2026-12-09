/**
 * kitchenReject + bulkStatus — the two KDS buttons that 404'd in production.
 *
 * Both controllers survived commit b89fe2cf; their route registrations did not.
 * `useKitchenActions.js` has called them the whole time, so Reject and Start-all
 * on the kitchen board have been dead. These tests are about the handlers
 * themselves — a human pressing those buttons — independent of whether a paired
 * screen may also press them.
 *
 * The stock half is the part worth reading. Rejecting an order un-sells it, so
 * the ingredients it reserved have to come back, and this codebase has exactly
 * one way to move `Ingredient.currentStock`.
 *
 * Run: cd server && node --test src/controllers/kitchenRejectBulkStatus.test.js
 */

import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

let mongod, Order, Ingredient, Recipe, Restaurant, StockLog;
let kitchenReject, bulkStatus;
let restaurant, rid;

before(async () => {
  mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongod.getUri());
  ({ default: Order } = await import('../models/Order.js'));
  ({ default: Ingredient } = await import('../models/Ingredient.js'));
  ({ default: Recipe } = await import('../models/Recipe.js'));
  ({ default: Restaurant } = await import('../models/Restaurant.js'));
  ({ default: StockLog } = await import('../models/StockLog.js'));
  ({ kitchenReject, bulkStatus } = await import('./order.controller.js'));
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([
    Order.deleteMany({}), Ingredient.deleteMany({}), Recipe.deleteMany({}),
    Restaurant.deleteMany({}), StockLog.deleteMany({}),
  ]);
  restaurant = await Restaurant.create({
    name: 'Test Resto', slug: 'kr-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
    owner: { name: 'Owner', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '9', passwordHash: 'x' },
  });
  rid = restaurant._id.toString();
});

const staffId = () => new mongoose.Types.ObjectId().toString();

function makeReq(overrides = {}) {
  return {
    params: {}, body: {},
    user: { id: staffId(), role: 'kitchen', restaurantId: rid },
    app: { get: () => null },
    ...overrides,
  };
}

function makeRes() {
  const res = { statusCode: 200 };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  return res;
}

const createOrder = (status = 'received', extra = {}) => Order.create({
  restaurantId: rid, orderType: 'dine_in', orderNumber: `ORD-${Math.random().toString(36).slice(2, 8)}`,
  status, totalAmount: 100, items: [{ name: 'Bread', price: 100, quantity: 2 }], ...extra,
});

// ─────────────────────────────────────────────────────────────── kitchenReject

describe('kitchenReject', () => {
  it('cancels a received order and records who and why', async () => {
    const order = await createOrder('received');
    const res = makeRes();
    await kitchenReject(
      makeReq({ params: { restaurantId: rid, orderId: order._id.toString() }, body: { reason: '86 the bread' } }),
      res, (err) => { throw err; },
    );
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const after = await Order.findById(order._id).lean();
    assert.equal(after.status, 'cancelled');
    assert.equal(after.cancelledBy, 'kitchen');
    assert.equal(after.cancelReason, '86 the bread');
  });

  it('cancels a preparing order too — the kitchen can give up mid-cook', async () => {
    const order = await createOrder('preparing');
    const res = makeRes();
    await kitchenReject(
      makeReq({ params: { restaurantId: rid, orderId: order._id.toString() }, body: { reason: 'burnt' } }),
      res, (err) => { throw err; },
    );
    assert.equal(res.statusCode, 200);
    assert.equal((await Order.findById(order._id).lean()).status, 'cancelled');
  });

  it('refuses an empty reason — a cancelled order with no reason is unanswerable later', async () => {
    const order = await createOrder('received');
    const res = makeRes();
    await kitchenReject(
      makeReq({ params: { restaurantId: rid, orderId: order._id.toString() }, body: { reason: '   ' } }),
      res, (err) => { throw err; },
    );
    assert.equal(res.statusCode, 400);
    assert.equal((await Order.findById(order._id).lean()).status, 'received', 'the order must be untouched');
  });

  it('refuses an over-long reason', async () => {
    const order = await createOrder('received');
    const res = makeRes();
    await kitchenReject(
      makeReq({ params: { restaurantId: rid, orderId: order._id.toString() }, body: { reason: 'x'.repeat(201) } }),
      res, (err) => { throw err; },
    );
    assert.equal(res.statusCode, 400);
  });

  it('404s on an order already served — reject is for live tickets', async () => {
    const order = await createOrder('served');
    const res = makeRes();
    await kitchenReject(
      makeReq({ params: { restaurantId: rid, orderId: order._id.toString() }, body: { reason: 'too late' } }),
      res, (err) => { throw err; },
    );
    assert.equal(res.statusCode, 404);
  });

  it("refuses another outlet's order", async () => {
    const order = await createOrder('received');
    const res = makeRes();
    await kitchenReject(
      makeReq({
        params: { restaurantId: new mongoose.Types.ObjectId().toString(), orderId: order._id.toString() },
        body: { reason: 'nope' },
      }),
      res, (err) => { assert.equal(err.status, 403); },
    );
    assert.equal((await Order.findById(order._id).lean()).status, 'received');
  });

  // ── stock ────────────────────────────────────────────────────────────────
  //
  // The reason this endpoint could not simply be re-added as it was: cancelling
  // an order un-sells it. `cancelOrder` and `rejectOrder` both hand the
  // ingredients back; this one silently did not, so every Reject press leaked
  // the recipe quantity out of stock permanently.

  it('gives the ingredients back', async () => {
    const menuItemId = new mongoose.Types.ObjectId();
    // 10 opening, 4 already deducted when the order was placed (2 units x 2g).
    const ingredient = await Ingredient.create({ restaurantId: rid, name: 'Flour', unit: 'g', currentStock: 6, minimumStock: 0 });
    await Recipe.create({ restaurantId: rid, menuItemId, ingredients: [{ ingredientId: ingredient._id, quantity: 2, unit: 'g' }] });
    const order = await createOrder('preparing', { items: [{ menuItemId, name: 'Bread', price: 100, quantity: 2 }] });

    const res = makeRes();
    await kitchenReject(
      makeReq({ params: { restaurantId: rid, orderId: order._id.toString() }, body: { reason: '86 the bread' } }),
      res, (err) => { throw err; },
    );
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal((await Ingredient.findById(ingredient._id).lean()).currentStock, 10, 'the 4g the order reserved must come back');
  });

  it('writes the restore to the stock ledger, so it went through the mutator', async () => {
    const menuItemId = new mongoose.Types.ObjectId();
    const ingredient = await Ingredient.create({ restaurantId: rid, name: 'Flour', unit: 'g', currentStock: 6, minimumStock: 0 });
    await Recipe.create({ restaurantId: rid, menuItemId, ingredients: [{ ingredientId: ingredient._id, quantity: 2, unit: 'g' }] });
    const order = await createOrder('preparing', { items: [{ menuItemId, name: 'Bread', price: 100, quantity: 2 }] });

    await kitchenReject(
      makeReq({ params: { restaurantId: rid, orderId: order._id.toString() }, body: { reason: '86' } }),
      makeRes(), (err) => { throw err; },
    );
    const logs = await StockLog.find({ ingredientId: ingredient._id }).lean();
    assert.equal(logs.length, 1, 'exactly one ledger row for the restore');
    assert.equal(logs[0].quantity, 4, 'signed +4 back in');
  });

  it('hands the bill back only once, however many ways it dies', async () => {
    // A bill can die more than once — a Reject here, a status PATCH to cancelled
    // after it. The whole-order restore claim exists for exactly this.
    const menuItemId = new mongoose.Types.ObjectId();
    const ingredient = await Ingredient.create({ restaurantId: rid, name: 'Flour', unit: 'g', currentStock: 6, minimumStock: 0 });
    await Recipe.create({ restaurantId: rid, menuItemId, ingredients: [{ ingredientId: ingredient._id, quantity: 2, unit: 'g' }] });
    const order = await createOrder('preparing', { items: [{ menuItemId, name: 'Bread', price: 100, quantity: 2 }] });

    const req = makeReq({ params: { restaurantId: rid, orderId: order._id.toString() }, body: { reason: '86' } });
    await kitchenReject(req, makeRes(), (err) => { throw err; });
    // Put it back on the board and reject it a second time.
    await Order.updateOne({ _id: order._id }, { $set: { status: 'preparing' } });
    await kitchenReject(req, makeRes(), (err) => { throw err; });

    assert.equal((await Ingredient.findById(ingredient._id).lean()).currentStock, 10, 'not 14 — the claim is spent');
  });

  /**
   * A screen rejects tickets too, and it is not a user: `performedBy` is the
   * string `kds:<deviceId>`. The ledger's actor column is an ObjectId, and the
   * guard in front of it used to be `ObjectId.isValid`, which has accepted any
   * 12-character string across mongoose majors — the constructor behind it
   * throws BSONError on one. That throw escapes updateIngredientStock →
   * routeOrderRestore → and is swallowed by restoreOrderStock, so the visible
   * failure is not a missing name on a row: it is the stock never coming back.
   */
  for (const deviceId of ['kds:tv-1', 'kds:kitchen1' /* exactly 12 chars — the trap */]) {
    it(`gives the ingredients back when a screen (${deviceId}) rejects`, async () => {
      const menuItemId = new mongoose.Types.ObjectId();
      const ingredient = await Ingredient.create({ restaurantId: rid, name: 'Flour', unit: 'g', currentStock: 6, minimumStock: 0 });
      await Recipe.create({ restaurantId: rid, menuItemId, ingredients: [{ ingredientId: ingredient._id, quantity: 2, unit: 'g' }] });
      const order = await createOrder('preparing', { items: [{ menuItemId, name: 'Bread', price: 100, quantity: 2 }] });

      const res = makeRes();
      await kitchenReject(
        makeReq({
          params: { restaurantId: rid, orderId: order._id.toString() },
          user: { id: deviceId, role: 'kds_device', restaurantId: rid },
          body: { reason: '86 the bread' },
        }),
        res, (err) => { throw err; },
      );
      assert.equal(res.statusCode, 200, JSON.stringify(res.body));
      assert.equal((await Ingredient.findById(ingredient._id).lean()).currentStock, 10, 'the stock must come back for a screen too');
      const log = await StockLog.findOne({ ingredientId: ingredient._id }).lean();
      assert.equal(log.quantity, 4);
      assert.equal(log.performedBy, undefined, 'a screen is not a user id — recorded as no actor, never as a wrong one');
    });
  }

  it('still cancels the order when it has no recipe to restore', async () => {
    const order = await createOrder('received');
    const res = makeRes();
    await kitchenReject(
      makeReq({ params: { restaurantId: rid, orderId: order._id.toString() }, body: { reason: 'no recipe here' } }),
      res, (err) => { throw err; },
    );
    assert.equal(res.statusCode, 200);
    assert.equal((await Order.findById(order._id).lean()).status, 'cancelled');
  });
});

// ─────────────────────────────────────────────────────────────────── bulkStatus

describe('bulkStatus', () => {
  it('starts several tickets at once', async () => {
    const a = await createOrder('received');
    const b = await createOrder('received');
    const res = makeRes();
    await bulkStatus(
      makeReq({ params: { restaurantId: rid }, body: { orderIds: [a._id.toString(), b._id.toString()], status: 'preparing' } }),
      res, (err) => { throw err; },
    );
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(res.body.updated, 2);
    assert.equal((await Order.findById(a._id).lean()).status, 'preparing');
    assert.equal((await Order.findById(b._id).lean()).status, 'preparing');
  });

  it('reports the ones it could not move rather than failing the batch', async () => {
    const live = await createOrder('received');
    const alreadyGoing = await createOrder('preparing');
    const res = makeRes();
    await bulkStatus(
      makeReq({ params: { restaurantId: rid }, body: { orderIds: [live._id.toString(), alreadyGoing._id.toString()], status: 'preparing' } }),
      res, (err) => { throw err; },
    );
    assert.equal(res.body.updated, 1);
    assert.equal(res.body.failed, 1);
    assert.equal(res.body.errors[0].reason, 'not_found_or_wrong_status');
  });

  it('only ever moves received → preparing', async () => {
    const order = await createOrder('received');
    const res = makeRes();
    await bulkStatus(
      makeReq({ params: { restaurantId: rid }, body: { orderIds: [order._id.toString()], status: 'cancelled' } }),
      res, (err) => { throw err; },
    );
    assert.equal(res.statusCode, 400);
    assert.equal((await Order.findById(order._id).lean()).status, 'received');
  });

  it('refuses an empty list and an over-long one', async () => {
    const empty = makeRes();
    await bulkStatus(makeReq({ params: { restaurantId: rid }, body: { orderIds: [], status: 'preparing' } }), empty, (e) => { throw e; });
    assert.equal(empty.statusCode, 400);

    const tooMany = makeRes();
    const ids = Array.from({ length: 21 }, () => new mongoose.Types.ObjectId().toString());
    await bulkStatus(makeReq({ params: { restaurantId: rid }, body: { orderIds: ids, status: 'preparing' } }), tooMany, (e) => { throw e; });
    assert.equal(tooMany.statusCode, 400);
  });

  it("cannot start another outlet's tickets", async () => {
    const order = await createOrder('received');
    await bulkStatus(
      makeReq({
        params: { restaurantId: new mongoose.Types.ObjectId().toString() },
        body: { orderIds: [order._id.toString()], status: 'preparing' },
      }),
      makeRes(), (err) => { assert.equal(err.status, 403); },
    );
    assert.equal((await Order.findById(order._id).lean()).status, 'received');
  });
});
