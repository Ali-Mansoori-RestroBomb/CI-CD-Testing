import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

/**
 * Integration tests for the unified kitchen board's three tap routes:
 * POST .../orders/:orderId/kds/done, POST .../orders/kds/done-many,
 * POST .../orders/:orderId/kds/undo. Spec: docs/superpowers/specs/2026-10-07-unified-kds-design.md §2.4.
 *
 * Harness copied from kdsRouteScope.test.js.
 */
describe('Unified KDS tap routes', () => {
  let mongod, app, Restaurant, Order, Session, signToken;
  let restaurant, otherRestaurant, token;

  async function issueUserToken({ restaurantId, role = 'owner', id, modulePerms }) {
    const jwt = signToken({ id: String(id), role, restaurantId: String(restaurantId), email: 'o@x.com', modulePerms });
    await Session.create({
      userId: id,
      userModel: 'Restaurant',
      restaurantId,
      tokenHash: crypto.createHash('sha256').update(jwt).digest('hex'),
    });
    return jwt;
  }

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    process.env.JWT_SECRET = 'x'.repeat(40);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    Session = (await import('../models/Session.js')).default;
    ({ signToken } = await import('../services/auth.service.js'));
    app = (await import('../app.js')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Order.deleteMany({}), Session.deleteMany({})]);
    token = 'kds-unified-token-1';
    restaurant = await Restaurant.create({
      name: 'Unified KDS Cafe', slug: 'unified-kds-' + Date.now() + Math.random().toString(36).slice(2, 6),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      flags: { unifiedKds: true },
      kdsDevices: [{ token, deviceId: 'tv-1', platform: 'android_tv' }],
    });
    otherRestaurant = await Restaurant.create({
      name: 'Other Diner', slug: 'unified-kds-b-' + Date.now() + Math.random().toString(36).slice(2, 6),
      orderType: 'delivery',
      owner: { name: 'O2', email: `o2${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      flags: { unifiedKds: true },
    });
  });

  const screen = (r) => r.set('Authorization', `Bearer ${token}`);

  test('a screen marks one line done; the order moves to preparing', async () => {
    const o = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'received',
      items: [{ name: 'Dosa', quantity: 1, price: 100 }, { name: 'Chai', quantity: 2, price: 20 }] });
    const res = await screen(request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/${o._id}/kds/done`).send({ itemIndexes: [0] }));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const after = await Order.findById(o._id).lean();
    assert.deepEqual(after.items.map((i) => i.preparedQty), [1, 0]);
    assert.equal(after.status, 'preparing');
  });

  test('the first received->preparing tap persists an ETA, not just emits one', async () => {
    // Fix round 1 item 3: updateOrderStatus computes and WRITES estimatedTime
    // in the same update as the status flip. The unified tap must do the same
    // — a response-only ETA would be lost the moment anyone re-reads the order.
    const o = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'received',
      items: [{ name: 'Dosa', quantity: 1, price: 100 }, { name: 'Chai', quantity: 2, price: 20 }] });
    const res = await screen(request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/${o._id}/kds/done`).send({ itemIndexes: [0] }));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.ok(res.body.estimatedTime != null, 'estimatedTime should be in the response');
    const after = await Order.findById(o._id).lean();
    assert.ok(after.estimatedTime != null, 'estimatedTime must be persisted, not just emitted');
    assert.equal(after.estimatedTime, res.body.estimatedTime);
  });

  test("'all' makes it ready with readyAt and an order:ready-equivalent emit does not throw", async () => {
    const o = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'preparing',
      items: [{ name: 'Dosa', quantity: 1, price: 100 }] });
    const res = await screen(request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/${o._id}/kds/done`).send({ itemIndexes: 'all' }));
    assert.equal(res.status, 200);
    const after = await Order.findById(o._id).lean();
    assert.equal(after.status, 'ready');
    assert.ok(after.readyAt);
  });

  test('two screens tapping different lines at once both land', async () => {
    const o = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'received',
      items: [{ name: 'A', quantity: 1, price: 1 }, { name: 'B', quantity: 1, price: 1 }, { name: 'C', quantity: 1, price: 1 }] });
    const url = `/api/v1/restaurants/${restaurant._id}/orders/${o._id}/kds/done`;
    const [r1, r2] = await Promise.all([
      screen(request(app).post(url).send({ itemIndexes: [0] })),
      screen(request(app).post(url).send({ itemIndexes: [1] })),
    ]);
    // With up to 3 retries each, both taps must land — a 409 here would mean
    // the retry loop gave up, not that the conflict was resolved correctly.
    assert.equal(r1.status, 200, JSON.stringify(r1.body));
    assert.equal(r2.status, 200, JSON.stringify(r2.body));
    const after = await Order.findById(o._id).lean();
    assert.equal(after.items.filter((i) => i.preparedQty === 1).length, 2, 'both ticks stuck');
    assert.equal(after.items[2].preparedQty, 0);
  });

  test('a writer holding a stale Mongoose doc cannot overwrite a tick that landed after it loaded', async () => {
    // Several services (orderRound.service.js, orderReconcile.service.js,
    // order.controller.js's reconcile/dispatch/move-to-table, table.controller.js's
    // bill/merge paths) load an Order as a full Mongoose document, mutate
    // `items` via markModified('items'), and `.save()` it some time later.
    // `.save()`'s own optimistic concurrency filters on `__v` — the tap's
    // conditional write must bump `__v` too, or a stale `.save()` started
    // before the tap can still land after it and silently erase the tick.
    const o = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'received',
      items: [{ name: 'Dosa', quantity: 1, price: 100 }, { name: 'Chai', quantity: 2, price: 20 }] });
    const staleDoc = await Order.findById(o._id);
    const res = await screen(request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/${o._id}/kds/done`).send({ itemIndexes: [0] }));
    assert.equal(res.status, 200, JSON.stringify(res.body));

    staleDoc.markModified('items');
    let threw = null;
    try {
      await staleDoc.save();
    } catch (err) {
      threw = err;
    }
    assert.ok(threw, 'a stale save must be refused, not silently overwrite the tick');
    assert.equal(threw.name, 'VersionError');

    const after = await Order.findById(o._id).lean();
    assert.equal(after.items[0].preparedQty, 1, 'the tick must survive the stale writer');
  });

  test('done on a served order is 409 with a code', async () => {
    const o = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'served',
      items: [{ name: 'Dosa', quantity: 1, price: 100 }] });
    const res = await screen(request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/${o._id}/kds/done`).send({ itemIndexes: [0] }));
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'order_left_kitchen');
  });

  test('undo returns a ready order to preparing; refused after served', async () => {
    const o = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'ready', readyAt: new Date(),
      items: [{ name: 'Dosa', quantity: 1, price: 100, preparedQty: 1 }] });
    const url = `/api/v1/restaurants/${restaurant._id}/orders/${o._id}/kds/undo`;
    const res = await screen(request(app).post(url).send({ itemIndexes: [0] }));
    assert.equal(res.status, 200);
    assert.equal((await Order.findById(o._id).lean()).status, 'preparing');
    await Order.updateOne({ _id: o._id }, { $set: { status: 'served' } });
    const again = await screen(request(app).post(url).send({ itemIndexes: [0] }));
    assert.equal(again.status, 409);
  });

  test('done-many ticks lines across orders in one request and reports per-order failures', async () => {
    const a = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'received', items: [{ name: 'Chai', quantity: 1, price: 1 }] });
    const b = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'served', items: [{ name: 'Chai', quantity: 1, price: 1 }] });
    const res = await screen(request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/kds/done-many`)
      .send({ entries: [{ orderId: String(a._id), itemIndex: 0 }, { orderId: String(b._id), itemIndex: 0 }] }));
    assert.equal(res.status, 200);
    assert.equal(res.body.orders.length, 1);
    assert.equal(res.body.failed.length, 1);
    assert.equal((await Order.findById(a._id).lean()).status, 'ready');
  });

  test("another outlet's order is 404, not touched", async () => {
    const other = await Order.create({ restaurantId: otherRestaurant._id, orderType: 'counter', status: 'received', items: [{ name: 'X', quantity: 1, price: 1 }] });
    const res = await screen(request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/${other._id}/kds/done`).send({ itemIndexes: [0] }));
    assert.equal(res.status, 404);
  });

  test('a cashier may tap done (same rules for every role)', async () => {
    const cashierToken = await issueUserToken({
      restaurantId: restaurant._id, role: 'cashier', id: new mongoose.Types.ObjectId(),
    });
    const o = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'received',
      items: [{ name: 'Dosa', quantity: 1, price: 100 }] });
    const res = await request(app)
      .post(`/api/v1/restaurants/${restaurant._id}/orders/${o._id}/kds/done`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ itemIndexes: [0] });
    assert.equal(res.status, 200, JSON.stringify(res.body));
  });

  test('flag off → 404 so old boards are untouched', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'flags.unifiedKds': false } });
    const o = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'received',
      items: [{ name: 'Dosa', quantity: 1, price: 100 }] });
    const res = await screen(request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/${o._id}/kds/done`).send({ itemIndexes: [0] }));
    assert.equal(res.status, 404);
    assert.equal(res.body.code, 'unified_kds_off');
  });

  test('board list is oldest first, has stations, and no cafe batches', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { segment: 'cafe', 'settings.kitchen.stations': [{ name: 'Bar', courseOrders: [5] }] } });
    const newer = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'received', items: [{ name: 'Chai', quantity: 1, price: 1, courseOrder: 5 }] });
    const older = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'received', items: [{ name: 'Chai', quantity: 1, price: 1, courseOrder: 5 }], createdAt: new Date(Date.now() - 600000) });
    const res = await screen(request(app).get(`/api/v1/restaurants/${restaurant._id}/orders`).query({ status: 'received,preparing,ready,out_for_delivery', view: 'kitchen' }));
    assert.equal(res.status, 200);
    assert.equal(res.body.batches, undefined);
    assert.deepEqual(res.body.orders.map((o) => String(o._id)), [String(older._id), String(newer._id)]);
    assert.equal(res.body.orders[0].items[0].kdsStation, 'Bar');
  });

  test('a ready order older than readyClearMinutes is not on the board', async () => {
    await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'ready', readyAt: new Date(Date.now() - 4 * 60000), items: [{ name: 'A', quantity: 1, price: 1, preparedQty: 1 }] });
    const res = await screen(request(app).get(`/api/v1/restaurants/${restaurant._id}/orders`).query({ status: 'received,preparing,ready', view: 'kitchen' }));
    assert.equal(res.body.orders.length, 0);
  });

  test('flag off: the cafe board payload is unchanged', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { segment: 'cafe', 'flags.unifiedKds': false } });
    await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'received', items: [{ name: 'A', quantity: 1, price: 1 }] });
    const res = await screen(request(app).get(`/api/v1/restaurants/${restaurant._id}/orders`).query({ status: 'received,preparing,ready', view: 'kitchen' }));
    assert.ok(Array.isArray(res.body.batches));
  });

  // Fix round 1 item 4: the client used to recompute "what did this tap touch"
  // itself, blind to station/course filtering — the server now hands back
  // exactly what it touched so the client's Undo can never over-reach.

  test('kds/done responds with kdsTouched = the indices actually ticked', async () => {
    const o = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'received',
      items: [{ name: 'Dosa', quantity: 1, price: 100 }, { name: 'Chai', quantity: 2, price: 20 }] });
    const res = await screen(request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/${o._id}/kds/done`).send({ itemIndexes: [0] }));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.kdsTouched, [0]);
  });

  test("a station-scoped 'all' tap reports kdsTouched = only that station's lines, not the whole order", async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: {
      'settings.kitchen.stations': [{ name: 'Bar', courseOrders: [5] }, { name: 'Grill', courseOrders: [1] }],
    } });
    const o = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'received',
      items: [
        { name: 'Mojito', quantity: 1, price: 10, courseOrder: 5 },
        { name: 'Kebab', quantity: 1, price: 10, courseOrder: 1 },
        { name: 'Cola', quantity: 1, price: 10, courseOrder: 5 },
      ] });
    const res = await screen(request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/${o._id}/kds/done`)
      .send({ itemIndexes: 'all', station: 'Bar' }));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.kdsTouched, [0, 2], 'only the Bar lines should be reported as touched');
    const after = await Order.findById(o._id).lean();
    assert.equal(after.items[0].preparedQty, 1);
    assert.equal(after.items[1].preparedQty, 0, "Grill's line must be untouched by a Bar-scoped tap");
    assert.equal(after.items[2].preparedQty, 1);
    // The Grill line is still outstanding, so the order itself cannot be ready.
    assert.equal(after.status, 'preparing');
  });

  test('kds/done-many responds with kdsTouched on each successful order', async () => {
    const a = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'received', items: [{ name: 'Chai', quantity: 1, price: 1 }] });
    const res = await screen(request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/kds/done-many`)
      .send({ entries: [{ orderId: String(a._id), itemIndex: 0 }] }));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.orders.length, 1);
    assert.deepEqual(res.body.orders[0].kdsTouched, [0]);
  });

  test('a busy unified board with 30 open tickets loses none to the default page limit', async () => {
    // The kitchen client sends no `limit` — listOrders' default (25) must not apply
    // to a flagged store, or tickets past #25 would silently vanish from the board.
    for (let i = 0; i < 30; i++) {
      // Sequential, not insertMany: orderNumber is assigned by a pre-save hook that
      // insertMany bypasses, which would otherwise collide every row on null.
      await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'received', items: [{ name: 'Chai', quantity: 1, price: 1 }] });
    }
    const res = await screen(request(app).get(`/api/v1/restaurants/${restaurant._id}/orders`).query({ status: 'received,preparing,ready,out_for_delivery', view: 'kitchen' }));
    assert.equal(res.status, 200);
    assert.equal(res.body.orders.length, 30);
    assert.equal(res.body.total, 30);
  });
  // ---------------------------------------------------------- final fix wave

  test("kdsTouched excludes a line that was already done, so undoing the tap leaves it done", async () => {
    const o = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'preparing',
      items: [{ name: 'Dosa', quantity: 1, price: 100, preparedQty: 1 }, { name: 'Chai', quantity: 1, price: 20 }] });
    const done = await screen(request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/${o._id}/kds/done`).send({ itemIndexes: 'all' }));
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.deepEqual(done.body.kdsTouched, [1]);
    const undo = await screen(request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/${o._id}/kds/undo`).send({ itemIndexes: done.body.kdsTouched }));
    assert.equal(undo.status, 200, JSON.stringify(undo.body));
    const after = await Order.findById(o._id).lean();
    assert.deepEqual(after.items.map((i) => i.preparedQty), [1, 0]);
  });

  test("'all' on a preparing order whose live lines are all done (last line voided) makes it ready", async () => {
    const o = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'preparing',
      items: [{ name: 'Dosa', quantity: 1, price: 100, preparedQty: 1 }, { name: 'Vada', quantity: 1, price: 40, billAdjustment: { voided: true } }] });
    const res = await screen(request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/${o._id}/kds/done`).send({ itemIndexes: 'all' }));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const after = await Order.findById(o._id).lean();
    assert.equal(after.status, 'ready');
    assert.ok(after.readyAt);
  });

  test("rail on: 'all' on an active course with only done/voided lines finishes that course", async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'settings.kitchen.railModeEnabled': true } });
    const o = await Order.create({ restaurantId: restaurant._id, orderType: 'dine_in', status: 'preparing',
      items: [
        { name: 'Soup', quantity: 1, price: 10, courseOrder: 1, preparedQty: 1 },
        { name: 'Salad', quantity: 1, price: 10, courseOrder: 1, billAdjustment: { voided: true } },
        { name: 'Curry', quantity: 1, price: 10, courseOrder: 2 },
      ],
      waveProgress: [{ courseOrder: 1, status: 'active' }, { courseOrder: 2, status: 'queued' }] });
    const res = await screen(request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/${o._id}/kds/done`).send({ itemIndexes: 'all' }));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const after = await Order.findById(o._id).lean();
    assert.equal(after.waveProgress[0].status, 'done_cooking');
    assert.equal(after.items[2].preparedQty || 0, 0);
  });

  test('rail off: an order still carrying waveProgress is one plain ticket (later course tappable)', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'settings.kitchen.railModeEnabled': false } });
    const o = await Order.create({ restaurantId: restaurant._id, orderType: 'dine_in', status: 'preparing',
      items: [{ name: 'Soup', quantity: 1, price: 10, courseOrder: 1 }, { name: 'Curry', quantity: 1, price: 10, courseOrder: 2 }],
      waveProgress: [{ courseOrder: 1, status: 'active' }, { courseOrder: 2, status: 'queued' }] });
    const tap = await screen(request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/${o._id}/kds/done`).send({ itemIndexes: [1] }));
    assert.equal(tap.status, 200, JSON.stringify(tap.body));
    const all = await screen(request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/${o._id}/kds/done`).send({ itemIndexes: 'all' }));
    assert.equal(all.status, 200, JSON.stringify(all.body));
    const after = await Order.findById(o._id).lean();
    assert.equal(after.status, 'ready');
  });

  test('rail on: the same later-course tap is refused', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'settings.kitchen.railModeEnabled': true } });
    const o = await Order.create({ restaurantId: restaurant._id, orderType: 'dine_in', status: 'preparing',
      items: [{ name: 'Soup', quantity: 1, price: 10, courseOrder: 1 }, { name: 'Curry', quantity: 1, price: 10, courseOrder: 2 }],
      waveProgress: [{ courseOrder: 1, status: 'active' }, { courseOrder: 2, status: 'queued' }] });
    const tap = await screen(request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/${o._id}/kds/done`).send({ itemIndexes: [1] }));
    assert.equal(tap.status, 409);
    assert.equal(tap.body.code, 'not_current_course');
  });

  test('stale ready orders are cleared by the QUERY — more than the 200 cap of them cannot push a live ticket off', async () => {
    const live = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'received',
      items: [{ name: 'Dosa', quantity: 1, price: 1 }], createdAt: new Date(Date.now() - 3600000) });
    const fresh = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'ready', readyAt: new Date(),
      items: [{ name: 'Chai', quantity: 1, price: 1, preparedQty: 1 }], createdAt: new Date(Date.now() - 1800000) });
    const staleAt = new Date(Date.now() - 30 * 60000);
    // Newer than the live ticket, so the newest-first 200 window would be all
    // stale ready orders if the clear ran only after the query.
    await Order.insertMany(Array.from({ length: 205 }, (_, i) => ({
      restaurantId: restaurant._id, orderNumber: `ORD-S${i}`, orderType: 'counter', status: 'ready', readyAt: staleAt,
      items: [{ name: 'A', quantity: 1, price: 1, preparedQty: 1 }], createdAt: new Date(Date.now() - 60000 + i),
    })));
    const res = await screen(request(app).get(`/api/v1/restaurants/${restaurant._id}/orders`).query({ status: 'received,preparing,ready,out_for_delivery', view: 'kitchen' }));
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.orders.map((o) => String(o._id)), [String(live._id), String(fresh._id)]);
    assert.equal(res.body.total, 2);
  });

  test('serveStep on: ready orders stay on the board however old', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'settings.kitchen.kds.serveStep': true } });
    const old = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'ready', readyAt: new Date(Date.now() - 60 * 60000),
      items: [{ name: 'A', quantity: 1, price: 1, preparedQty: 1 }] });
    const res = await screen(request(app).get(`/api/v1/restaurants/${restaurant._id}/orders`).query({ status: 'received,preparing,ready', view: 'kitchen' }));
    assert.deepEqual(res.body.orders.map((o) => String(o._id)), [String(old._id)]);
  });

  test('station filter on the unified board still works (reuses the kitchen lookup)', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'settings.kitchen.stations': [{ name: 'Bar', courseOrders: [5] }, { name: 'Grill', courseOrders: [1] }] } });
    const bar = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'received', items: [{ name: 'Mojito', quantity: 1, price: 1, courseOrder: 5 }] });
    await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'received', items: [{ name: 'Kebab', quantity: 1, price: 1, courseOrder: 1 }] });
    const res = await screen(request(app).get(`/api/v1/restaurants/${restaurant._id}/orders`).query({ status: 'received,preparing,ready', view: 'kitchen', station: 'Bar' }));
    assert.deepEqual(res.body.orders.map((o) => String(o._id)), [String(bar._id)]);
  });
});
