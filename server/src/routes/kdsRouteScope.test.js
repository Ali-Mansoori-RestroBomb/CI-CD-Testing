import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

/**
 * A TV lifted from a kitchen must not become a way into the books. The device token
 * opens exactly the board's own routes and nothing else.
 *
 * The load-bearing half of this file is the refusal list, not the allow list: it
 * walks real routes off every forbidden area named in the spec — the cash
 * register, settings, menu writes, reports — plus the order routes sitting one
 * line away from an opened one in the same router.
 */
describe('KDS device route scope', () => {
  let mongod, app, Restaurant, Order, OrderAudit, Session, signToken;
  let restaurant, otherRestaurant, token, otherToken, ownerToken;

  /** A real staff session: a signed JWT plus the Session row `authenticate` looks up. */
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
    OrderAudit = (await import('../models/OrderAudit.js')).default;
    Session = (await import('../models/Session.js')).default;
    ({ signToken } = await import('../services/auth.service.js'));
    app = (await import('../app.js')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}), Order.deleteMany({}), OrderAudit.deleteMany({}), Session.deleteMany({}),
    ]);
    token = 'kds-token-1';
    otherToken = 'kds-token-2';
    restaurant = await Restaurant.create({
      name: 'KDS Cafe', slug: 'kds-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      kdsDevices: [{ token, deviceId: 'tv-1', platform: 'android_tv' }],
    });
    otherRestaurant = await Restaurant.create({
      name: 'Other Diner', slug: 'kds-b-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O2', email: `o2${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      kdsDevices: [{ token: otherToken, deviceId: 'tv-2', platform: 'android_tv' }],
    });
    ownerToken = await issueUserToken({ restaurantId: restaurant._id, id: restaurant._id });
  });

  const auth = (r) => r.set('Authorization', `Bearer ${token}`);
  const asOwner = (r) => r.set('Authorization', `Bearer ${ownerToken}`);
  const makeOrder = (status = 'received', extra = {}) => Order.create({
    restaurantId: restaurant._id, orderType: 'dine_in', status,
    items: [{ name: 'Chai', quantity: 2, price: 20 }], ...extra,
  });
  /** Auth is settled before the handler runs, so anything but 401/403 means the door opened. */
  const assertAllowed = (res, why) => {
    assert.ok(res.status !== 401 && res.status !== 403, `${why} — expected the door open, got ${res.status} ${JSON.stringify(res.body)}`);
  };
  const assertRefused = (res, why) => {
    assert.ok(res.status === 401 || res.status === 403, `${why} — expected rejection, got ${res.status} ${JSON.stringify(res.body)}`);
  };

  // ---------------------------------------------------------------- allowed

  test('the board can read its orders', async () => {
    const res = await auth(request(app).get(`/api/v1/restaurants/${restaurant._id}/orders`));
    assert.notEqual(res.status, 401, 'a paired screen must be able to read the board');
    assert.notEqual(res.status, 403);
  });

  test('the board reads real orders, not just an open door', async () => {
    await Order.create({
      restaurantId: restaurant._id, orderType: 'dine_in', status: 'preparing',
      items: [{ name: 'Chai', quantity: 2, price: 20 }],
    });
    const res = await auth(
      request(app).get(`/api/v1/restaurants/${restaurant._id}/orders`).query({ status: 'received,preparing', view: 'kitchen' })
    );
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const orders = Array.isArray(res.body) ? res.body : res.body.orders;
    assert.equal(orders.length, 1);
    assert.equal(orders[0].items[0].name, 'Chai');
  });

  test('the board can list riders for the delivery hand-off', async () => {
    const res = await auth(request(app).get(`/api/v1/restaurants/${restaurant._id}/riders`));
    assertAllowed(res, 'GET /riders');
  });

  test('the board can mark cafe items done', async () => {
    const res = await auth(
      request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/mark-cafe-items-done`).send({ entries: [] })
    );
    assertAllowed(res, 'POST /orders/mark-cafe-items-done');
  });

  // Unified kitchen board (flags.unifiedKds) tap routes. The flag is off on this
  // restaurant, so the handler itself answers 404 `unified_kds_off` — that is
  // still "the door opened": device auth never 401/403'd a paired screen.
  test('the board can tap done on a ticket', async () => {
    const order = await makeOrder('received');
    const res = await auth(
      request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/${order._id}/kds/done`).send({ itemIndexes: [0] })
    );
    assertAllowed(res, 'POST /orders/:orderId/kds/done');
  });

  test('the board can tap done-many', async () => {
    const res = await auth(
      request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/kds/done-many`).send({ entries: [] })
    );
    assertAllowed(res, 'POST /orders/kds/done-many');
  });

  test('the board can tap undo', async () => {
    const order = await makeOrder('ready', { readyAt: new Date() });
    const res = await auth(
      request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/${order._id}/kds/undo`).send({ itemIndexes: [0] })
    );
    assertAllowed(res, 'POST /orders/:orderId/kds/undo');
  });

  test('the board can mark a wave done for a batch', async () => {
    const res = await auth(
      request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/wave-done-batch`).send({ orderIds: [], courseOrder: 1 })
    );
    assertAllowed(res, 'POST /orders/wave-done-batch');
  });

  test('marking a wave done really moves the order, not just past the guard', async () => {
    const order = await Order.create({
      restaurantId: restaurant._id, orderType: 'dine_in', status: 'preparing',
      items: [{ name: 'Chai', quantity: 1, price: 20 }],
      waveProgress: [{ courseOrder: 1, status: 'active' }],
    });
    const res = await auth(
      request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/wave-done-batch`)
        .send({ orderIds: [String(order._id)], courseOrder: 1 })
    );
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.updated, 1);
    const after = await Order.findById(order._id).lean();
    assert.equal(after.waveProgress[0].status, 'done_cooking');
  });

  /**
   * The cafe board's Call Pickup column (spotServe) puts a Serve button on every
   * item and DONE ALL on every order. Both call mark-items-served; when that route
   * took only a user session, every tap on a paired TV was refused and the
   * buttons looked dead (Benne Podi, Oct 2026). A screen can already PATCH an
   * order to served, so this opens nothing new.
   */
  test('the board can serve made items from the Call Pickup column', async () => {
    const order = await makeOrder('ready', { items: [{ name: 'Chai', quantity: 2, price: 20, preparedQty: 2 }] });
    const res = await auth(
      request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/mark-items-served`)
        .send({ entries: [{ orderId: String(order._id), itemIndex: 0 }] })
    );
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const after = await Order.findById(order._id).lean();
    assert.equal(after.items[0].served, true);
    assert.equal(after.status, 'served');
  });

  test('the board can move a ticket along', async () => {
    const order = await makeOrder('received');
    const res = await auth(
      request(app).patch(`/api/v1/restaurants/${restaurant._id}/orders/${order._id}/status`).send({ status: 'preparing' })
    );
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((await Order.findById(order._id).lean()).status, 'preparing');
  });

  /**
   * `updateOrderStatus` is the only one of the eight that records an audit row,
   * and OrderAudit.performedBy.id is typed ObjectId while a screen's id is the
   * string `kds:<deviceId>`. The write is wrapped in a swallowing try/catch, so a
   * broken cast does not fail the request — it silently loses the answer to "who
   * marked this ready?" for every action taken on a TV.
   */
  test('a screen leaves its name on the status change it made', async () => {
    const order = await makeOrder('received');
    await auth(
      request(app).patch(`/api/v1/restaurants/${restaurant._id}/orders/${order._id}/status`).send({ status: 'ready' })
    );
    const audit = await OrderAudit.findOne({ orderId: order._id }).lean();
    assert.ok(audit, 'the status change must be audited, not silently dropped');
    assert.equal(audit.action, 'status_change');
    assert.equal(audit.performedBy.role, 'kds_device');
    assert.equal(audit.performedBy.name, 'kds:tv-1', 'which screen did it');
    assert.equal(audit.performedBy.id, null, 'a device is not a user id');
  });

  test('the board can mark a single wave done', async () => {
    const order = await makeOrder('preparing', { waveProgress: [{ courseOrder: 1, status: 'active' }] });
    const res = await auth(
      request(app).patch(`/api/v1/restaurants/${restaurant._id}/orders/${order._id}/wave-done`).send({ courseOrder: 1 })
    );
    assertAllowed(res, 'PATCH /orders/:orderId/wave-done');
  });

  test('the board can start a batch of tickets', async () => {
    const order = await makeOrder('received');
    const res = await auth(
      request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/bulk-status`)
        .send({ orderIds: [String(order._id)], status: 'preparing' })
    );
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.updated, 1);
  });

  test('the board can reject a ticket it cannot cook', async () => {
    const order = await makeOrder('received');
    const res = await auth(
      request(app).patch(`/api/v1/restaurants/${restaurant._id}/orders/${order._id}/kitchen-reject`).send({ reason: '86 the bread' })
    );
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((await Order.findById(order._id).lean()).status, 'cancelled');
  });

  // ---------------------------------------------------------------- refused

  test('the board cannot read the cash register', async () => {
    const res = await auth(request(app).get(`/api/v1/restaurants/${restaurant._id}/shifts/current`));
    assertRefused(res, 'GET /shifts/current');
  });

  test('the board cannot read the day-end drawer report', async () => {
    const res = await auth(request(app).get(`/api/v1/restaurants/${restaurant._id}/shifts/report`));
    assertRefused(res, 'GET /shifts/report');
  });

  test("the board cannot read the chefs' work queues", async () => {
    const res = await auth(request(app).get(`/api/v1/restaurants/${restaurant._id}/orders/kitchen/queues`));
    assertRefused(res, 'GET /orders/kitchen/queues');
  });

  test("the board cannot invoke kitchen voice actions", async () => {
    const res = await auth(
      request(app)
        .post(`/api/v1/restaurants/${restaurant._id}/orders/kitchen/voice-action`)
        .send({ action: 'skip' })
    );
    assertRefused(res, 'POST /orders/kitchen/voice-action');
  });

  test('the board cannot change settings', async () => {
    const res = await auth(request(app).patch('/api/v1/restaurants/me').send({ name: 'Pwned' }));
    assertRefused(res, 'PATCH /restaurants/me');
    const r = await Restaurant.findById(restaurant._id).lean();
    assert.equal(r.name, 'KDS Cafe', 'the restaurant must be untouched');
  });

  test('the board cannot change assistant settings', async () => {
    const res = await auth(request(app).patch('/api/v1/restaurants/me/settings/assistant').send({ enabled: false }));
    assertRefused(res, 'PATCH /restaurants/me/settings/assistant');
  });

  test('the board cannot write the menu', async () => {
    const res = await auth(
      request(app).patch(`/api/v1/restaurants/${restaurant._id}/menu/items/${new mongoose.Types.ObjectId()}`).send({ price: 1 })
    );
    assertRefused(res, 'PATCH /menu/items/:itemId');
  });

  test('the board cannot read the menu either — the KDS never asks for it', async () => {
    const res = await auth(request(app).get(`/api/v1/restaurants/${restaurant._id}/menu/items`));
    assertRefused(res, 'GET /menu/items');
  });

  test("the board cannot read the day's report", async () => {
    const res = await auth(request(app).get(`/api/v1/restaurants/${restaurant._id}/orders/today-summary`));
    assertRefused(res, 'GET /orders/today-summary');
  });

  test('the board cannot read the GST report', async () => {
    const res = await auth(request(app).get(`/api/v1/restaurants/${restaurant._id}/reports/gst`));
    assertRefused(res, 'GET /reports/gst');
  });

  test('the board cannot punch an order', async () => {
    const res = await auth(request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/manual`).send({ items: [] }));
    assertRefused(res, 'POST /orders/manual');
  });

  test('the board cannot create a rider, only list them', async () => {
    const res = await auth(
      request(app).post(`/api/v1/restaurants/${restaurant._id}/riders`).send({ name: 'R', phone: '9' })
    );
    assertRefused(res, 'POST /riders');
  });

  /**
   * The sharpest cases: neighbours of an opened route in the same router file.
   * If the mount ever widens from the eight to "the orders router", these break.
   */
  test('the board cannot read the orders summary — one line away from a route it can use', async () => {
    const res = await auth(request(app).get(`/api/v1/restaurants/${restaurant._id}/orders/summary`));
    assertRefused(res, 'GET /orders/summary');
  });

  test('the board cannot read pipeline counts', async () => {
    const res = await auth(request(app).get(`/api/v1/restaurants/${restaurant._id}/orders/pipeline-counts`));
    assertRefused(res, 'GET /orders/pipeline-counts');
  });

  test('the board cannot settle an order', async () => {
    const order = await Order.create({
      restaurantId: restaurant._id, orderType: 'counter', status: 'ready',
      items: [{ name: 'Chai', quantity: 1, price: 20 }],
    });
    const res = await auth(
      request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/${order._id}/settle`).send({ paymentMethod: 'cash' })
    );
    assertRefused(res, 'POST /orders/:orderId/settle');
    const after = await Order.findById(order._id).lean();
    assert.notEqual(after.status, 'served');
  });

  test('the board cannot read the inventory', async () => {
    const res = await auth(request(app).get(`/api/v1/restaurants/${restaurant._id}/inventory/ingredients`));
    assertRefused(res, 'GET /inventory/ingredients');
  });

  /**
   * A deliberate exclusion, not an oversight: the board lists riders so a
   * delivery ticket can show a name, but assigning one writes `req.user.id` to
   * `order.delivery.assignedBy`, an ObjectId path. A screen's id is the string
   * `kds:<deviceId>` and would CastError. If assign-rider is ever wanted on a TV,
   * that handler has to learn about device principals first.
   */
  test('the board cannot assign a rider, though it can list them', async () => {
    const order = await makeOrder('ready', { orderType: 'delivery' });
    const res = await auth(
      request(app).patch(`/api/v1/restaurants/${restaurant._id}/orders/${order._id}/assign-rider`)
        .send({ riderId: String(new mongoose.Types.ObjectId()) })
    );
    assertRefused(res, 'PATCH /orders/:orderId/assign-rider');
  });

  // ------------------------------------------------------- scope and revocation

  test("a screen paired to one outlet cannot read another outlet's board", async () => {
    const res = await auth(request(app).get(`/api/v1/restaurants/${otherRestaurant._id}/orders`));
    assertRefused(res, "device A reading restaurant B's orders");
  });

  test("a screen paired to one outlet cannot act on another outlet's orders", async () => {
    const res = await auth(
      request(app).post(`/api/v1/restaurants/${otherRestaurant._id}/orders/wave-done-batch`)
        .send({ orderIds: [], courseOrder: 1 })
    );
    assertRefused(res, "device A acting on restaurant B's orders");
  });

  test('a revoked screen loses the board immediately', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $pull: { kdsDevices: { deviceId: 'tv-1' } } });
    const res = await auth(request(app).get(`/api/v1/restaurants/${restaurant._id}/orders`));
    assertRefused(res, 'revoked device');
  });

  test('an unknown bearer token is still refused on an opened route', async () => {
    const res = await request(app)
      .get(`/api/v1/restaurants/${restaurant._id}/orders`)
      .set('Authorization', 'Bearer not-a-token-at-all');
    assertRefused(res, 'garbage token on GET /orders');
  });

  test('no Authorization header at all is still refused on an opened route', async () => {
    const res = await request(app).get(`/api/v1/restaurants/${restaurant._id}/orders`);
    assertRefused(res, 'anonymous GET /orders');
  });

  test('an expired plan stops the screen exactly as it stops a person', async () => {
    await Restaurant.updateOne(
      { _id: restaurant._id },
      { $set: { 'plan.isActive': false, 'plan.currentPeriodEndsAt': new Date(Date.now() - 86400000) } },
    );
    const res = await auth(request(app).get(`/api/v1/restaurants/${restaurant._id}/orders`));
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'PLAN_EXPIRED');
  });

  // ------------------------------------- unified KDS tap routes: same refusals
  //
  // Fix round 1 item 5: the three new tap routes sit behind the identical
  // kdsScreenOr(requireOrdersOps) door as every other board route, so they
  // must refuse exactly the same four ways. A fake orderId is fine for all
  // four cases below — each refusal happens in the auth/device/plan layer,
  // before the request ever reaches the kds controller or touches an order.

  const dummyOrderId = () => new mongoose.Types.ObjectId();
  const kdsTapRoutes = [
    { label: 'kds/done', url: (rid) => `/api/v1/restaurants/${rid}/orders/${dummyOrderId()}/kds/done`, body: { itemIndexes: [0] } },
    { label: 'kds/done-many', url: (rid) => `/api/v1/restaurants/${rid}/orders/kds/done-many`, body: { entries: [] } },
    { label: 'kds/undo', url: (rid) => `/api/v1/restaurants/${rid}/orders/${dummyOrderId()}/kds/undo`, body: { itemIndexes: [0] } },
  ];

  for (const { label, url, body } of kdsTapRoutes) {
    test(`${label}: no Authorization header at all is still refused`, async () => {
      const res = await request(app).post(url(restaurant._id)).send(body);
      assertRefused(res, `anonymous POST .../${label}`);
    });

    test(`${label}: a revoked screen loses the board immediately`, async () => {
      await Restaurant.updateOne({ _id: restaurant._id }, { $pull: { kdsDevices: { deviceId: 'tv-1' } } });
      const res = await auth(request(app).post(url(restaurant._id)).send(body));
      assertRefused(res, `revoked device POST .../${label}`);
    });

    test(`${label}: a screen paired to one outlet cannot act on another outlet's orders`, async () => {
      const res = await auth(request(app).post(url(otherRestaurant._id)).send(body));
      assertRefused(res, `device A acting on restaurant B's orders via ${label}`);
    });

    test(`${label}: an expired plan stops the screen exactly as it stops a person`, async () => {
      await Restaurant.updateOne(
        { _id: restaurant._id },
        { $set: { 'plan.isActive': false, 'plan.currentPeriodEndsAt': new Date(Date.now() - 86400000) } },
      );
      const res = await auth(request(app).post(url(restaurant._id)).send(body));
      assert.equal(res.status, 403);
      assert.equal(res.body.code, 'PLAN_EXPIRED');
    });
  }

  // ------------------------------------------------------------ humans unaffected

  test('a logged-in owner still reads the board', async () => {
    const res = await asOwner(request(app).get(`/api/v1/restaurants/${restaurant._id}/orders`));
    assert.equal(res.status, 200, JSON.stringify(res.body));
  });

  test('a logged-in owner still lists riders', async () => {
    const res = await asOwner(request(app).get(`/api/v1/restaurants/${restaurant._id}/riders`));
    assert.equal(res.status, 200, JSON.stringify(res.body));
  });

  test('a logged-in owner still marks cafe items done', async () => {
    const res = await asOwner(
      request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/mark-cafe-items-done`).send({ entries: [] })
    );
    assert.equal(res.status, 400, 'the handler ran and rejected the empty body, not the guard');
  });

  test('a logged-in owner still marks a wave done', async () => {
    const res = await asOwner(
      request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/wave-done-batch`).send({ orderIds: [], courseOrder: 1 })
    );
    assert.equal(res.status, 400, 'the handler ran and rejected the empty body, not the guard');
  });

  test('a logged-in owner still moves a ticket along', async () => {
    const order = await makeOrder('received');
    const res = await asOwner(
      request(app).patch(`/api/v1/restaurants/${restaurant._id}/orders/${order._id}/status`).send({ status: 'preparing' })
    );
    assert.equal(res.status, 200, JSON.stringify(res.body));
  });

  test("a logged-in owner's status change still records their user id", async () => {
    const order = await makeOrder('received');
    await asOwner(
      request(app).patch(`/api/v1/restaurants/${restaurant._id}/orders/${order._id}/status`).send({ status: 'ready' })
    );
    const audit = await OrderAudit.findOne({ orderId: order._id }).lean();
    assert.equal(String(audit.performedBy.id), String(restaurant._id), 'a person is still recorded by id');
    assert.equal(audit.performedBy.role, 'owner');
  });

  test('a logged-in owner still marks a single wave done', async () => {
    const order = await makeOrder('preparing', { waveProgress: [{ courseOrder: 1, status: 'active' }] });
    const res = await asOwner(
      request(app).patch(`/api/v1/restaurants/${restaurant._id}/orders/${order._id}/wave-done`).send({ courseOrder: 1 })
    );
    assert.equal(res.status, 200, JSON.stringify(res.body));
  });

  test('a logged-in owner still starts a batch of tickets', async () => {
    const order = await makeOrder('received');
    const res = await asOwner(
      request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/bulk-status`)
        .send({ orderIds: [String(order._id)], status: 'preparing' })
    );
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.updated, 1);
  });

  test('a logged-in owner still rejects a ticket', async () => {
    const order = await makeOrder('received');
    const res = await asOwner(
      request(app).patch(`/api/v1/restaurants/${restaurant._id}/orders/${order._id}/kitchen-reject`).send({ reason: 'no gas' })
    );
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((await Order.findById(order._id).lean()).status, 'cancelled');
  });

  /**
   * `bulk-status` batches exactly the transition `PATCH /orders/:id/status`
   * makes one at a time, so the two guards have to agree. Restored under
   * requireKitchen, it left a cashier on the counter view able to advance one
   * ticket and 403'd on Start-all.
   */
  test('a cashier can start a batch, exactly as they can advance one ticket', async () => {
    const cashierToken = await issueUserToken({
      restaurantId: restaurant._id, role: 'cashier', id: new mongoose.Types.ObjectId(),
    });
    const order = await makeOrder('received');
    const single = await makeOrder('received');

    const one = await request(app)
      .patch(`/api/v1/restaurants/${restaurant._id}/orders/${single._id}/status`)
      .set('Authorization', `Bearer ${cashierToken}`).send({ status: 'preparing' });
    assert.equal(one.status, 200, 'baseline: a cashier may advance a single ticket');

    const batch = await request(app)
      .post(`/api/v1/restaurants/${restaurant._id}/orders/bulk-status`)
      .set('Authorization', `Bearer ${cashierToken}`).send({ orderIds: [String(order._id)], status: 'preparing' });
    assert.equal(batch.status, 200, JSON.stringify(batch.body));
    assert.equal(batch.body.updated, 1);
  });

  test('a kitchen staff member still reads the board', async () => {
    const kitchenToken = await issueUserToken({
      restaurantId: restaurant._id, role: 'kitchen', id: new mongoose.Types.ObjectId(),
    });
    const res = await request(app)
      .get(`/api/v1/restaurants/${restaurant._id}/orders`)
      .set('Authorization', `Bearer ${kitchenToken}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
  });

  test("a cashier still cannot reach another outlet's board — the branch did not loosen the user path", async () => {
    const res = await asOwner(request(app).get(`/api/v1/restaurants/${otherRestaurant._id}/orders`));
    assertRefused(res, "owner of A reading restaurant B's orders");
  });

  /**
   * The wrapper skips the user chain for a device. If it ever skipped for a person
   * too, module ticks (#28) would stop being enforced on the eight routes and
   * nothing else would notice — a member restricted to Menu would get the board.
   */
  test('a staff member whose ticks exclude Orders is still refused on an opened route', async () => {
    const restricted = await issueUserToken({
      restaurantId: restaurant._id, role: 'kitchen', id: new mongoose.Types.ObjectId(), modulePerms: ['menu'],
    });
    const res = await request(app)
      .get(`/api/v1/restaurants/${restaurant._id}/orders`)
      .set('Authorization', `Bearer ${restricted}`);
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'MODULE_FORBIDDEN');
  });

  test('a revoked user session is still refused on an opened route', async () => {
    await Session.updateMany({}, { $set: { isRevoked: true } });
    const res = await asOwner(request(app).get(`/api/v1/restaurants/${restaurant._id}/orders`));
    assertRefused(res, 'revoked user session');
  });
});
