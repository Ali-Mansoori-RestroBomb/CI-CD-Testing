/**
 * v2OrderWiring — the order lifecycle is wired through the stock router.
 *
 * These are BEHAVIOURAL tests, not source-text ones. Each case drives a real
 * controller against an in-memory Mongo with flags.inventoryV2 off and then on,
 * and asserts which engine actually moved stock:
 *
 *   legacy outlet → MenuItem.stockRemaining drops, `menu:stock_update` is
 *                   emitted, legacy Ingredient.currentStock drops, v2 untouched
 *   v2 outlet     → IngredientV2.stock drops, and the legacy per-dish counter
 *                   does NOT run (no stockRemaining change, no socket emit)
 *
 * Two call sites additionally assert the failure contract: the v2 engine
 * rethrows on purpose, and punch / cancel must not let that abort work already
 * committed (the receipt, the KOT, the socket emit, the spot being freed).
 *
 * Run:
 *   cd server && MONGOMS_ARCH=arm64 node --test --test-timeout=120000 \
 *     src/controllers/v2OrderWiring.test.js
 */

import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer;
let Restaurant, MenuItem, Order, Table, TableSession;
let Ingredient, Recipe, PackagingRule;
let IngredientV2, RecipeV2, StockLogV2;
let InventoryAlert, Notification, PrintJob;
let createOrder, createManualOrder, cancelOrder, voidOrderItem;
let approvalRestoreOrderStock;
let ledger, router;

// ── harness ────────────────────────────────────────────────────────────────

/** Records every socket emit so a test can assert what the punch signalled. */
function recordingIo() {
  const emits = [];
  const sink = (room, ns) => ({
    emit(event, payload) { emits.push({ ns, room, event, payload }); },
  });
  return {
    emits,
    to(room) { return sink(room, null); },
    of(ns) { return { to(room) { return sink(room, ns); } }; },
    emitted(event) { return emits.filter((e) => e.event === event); },
  };
}

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
    setHeader(k, v) { this.headers[k] = v; },
    getHeader(k) { return this.headers[k]; },
  };
}

function mockReq({ restaurantId, io, body = {}, params = {}, user }) {
  const rid = String(restaurantId);
  return {
    params: { restaurantId: rid, ...params },
    body,
    user: user ?? { id: new mongoose.Types.ObjectId().toString(), role: 'owner', restaurantId: rid },
    app: { get: (k) => (k === 'io' ? io : null), set: () => {} },
    headers: {},
    get(h) { return this.headers[String(h).toLowerCase()]; },
    socket: { remoteAddress: '127.0.0.1' },
    ip: '127.0.0.1',
  };
}

/** Call a controller and surface whatever it handed to next() as a throw. */
async function drive(controller, req, res) {
  let nextErr = null;
  await controller(req, res, (err) => { nextErr = err || new Error('next() with no error'); });
  if (nextErr) throw nextErr;
  return res;
}

let seq = 0;
/**
 * One outlet wired for BOTH engines, so a test can prove which one ran:
 *   legacy — Ingredient "Batter" 5 kg + Recipe (100 g / dosa) + a bill-scope
 *            PackagingRule taking 1 "Box" per bill
 *   v2     — IngredientV2 "Batter v2" 5 kg + RecipeV2 item rule (100 g / dosa)
 * Both charge 0.1 kg per dosa, so the same order moves the same number either
 * way and only the collection it lands in differs.
 */
async function seedOutlet({ v2, printerType = 'none' }) {
  const n = ++seq;
  const rest = await Restaurant.create({
    name: `Outlet ${n}`,
    slug: `outlet-${Date.now()}-${n}`,
    owner: { name: 'Owner', email: `owner-${Date.now()}-${n}@test.com`, phone: '9999999999', passwordHash: 'h' },
    plan: { tier: 'growth', isActive: true },
    segment: 'cafe',
    settings: { printerType, kot: { enabled: printerType !== 'none' } },
    flags: { inventoryV2: v2 },
  });

  const dosa = await MenuItem.create({
    restaurantId: rest._id, name: 'Dosa', price: 90, category: 'Mains', isAvailable: true,
    stockTrackingEnabled: true, dailyStock: 5, stockRemaining: 5,
  });

  const batter = await Ingredient.create({ restaurantId: rest._id, name: 'Batter', unit: 'kg', currentStock: 5 });
  await Recipe.create({
    restaurantId: rest._id, menuItemId: dosa._id,
    ingredients: [{ ingredientId: batter._id, quantity: 100, unit: 'g' }],
  });
  const box = await Ingredient.create({
    restaurantId: rest._id, name: 'Box', unit: 'pcs', currentStock: 10, isPackaging: true,
  });
  await PackagingRule.create({
    restaurantId: rest._id, name: 'One box per bill', scope: 'bill', match: null,
    items: [{ ingredientId: box._id, quantity: 1 }],
  });

  const batterV2 = await ledger.createIngredient(rest._id, { name: 'Batter v2', unit: 'kg', stock: 5 });
  await RecipeV2.create({
    restaurantId: rest._id, scope: 'item', match: String(dosa._id),
    lines: [{ ingredientId: batterV2._id, qty: 100, unit: 'g' }],
  });

  const table = await Table.create({
    restaurantId: rest._id, tableNumber: n, qrToken: `qr-${Date.now()}-${n}`,
  });

  return { rest, dosa, batter, box, batterV2, table };
}

const legacyStock = async (id) => (await Ingredient.findById(id).lean()).currentStock;
const v2Stock = async (id) => (await IngredientV2.findById(id).lean()).stock;
const soldOutCounter = async (id) => (await MenuItem.findById(id).lean()).stockRemaining;

/** Punch `qty` dosas over the staff counter path and settle the deferred work. */
async function punchManual({ rest, dosa, io, qty = 2 }) {
  const req = mockReq({
    restaurantId: rest._id, io,
    body: { orderType: 'counter', items: [{ menuItemId: String(dosa._id), quantity: qty, price: 90 }] },
  });
  const res = await drive(createManualOrder, req, mockRes());
  assert.equal(res.statusCode, 201, `punch failed: ${JSON.stringify(res.body)}`);
  await res.punchSideEffects;
  return res;
}

/** Punch `qty` dosas over the customer PWA path and settle the deferred work. */
async function punchPwa({ rest, dosa, table, io, qty = 2 }) {
  const req = mockReq({
    restaurantId: rest._id, io,
    body: {
      restaurantId: String(rest._id),
      tableToken: table.qrToken,
      items: [{ menuItemId: String(dosa._id), quantity: qty, price: 90 }],
    },
  });
  const res = await drive(createOrder, req, mockRes());
  assert.equal(res.statusCode, 201, `punch failed: ${JSON.stringify(res.body)}`);
  await res.punchSideEffects;
  return res;
}

// ── setup ──────────────────────────────────────────────────────────────────

before(async () => {
  process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
  process.env.JWT_SECRET = 'test-secret-at-least-32-chars-long!!';
  mongoServer = await MongoMemoryServer.create({
    instance: { launchTimeout: 120000 },
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongoServer.getUri(), { dbName: 'v2OrderWiring' });

  Restaurant = (await import('../models/Restaurant.js')).default;
  MenuItem = (await import('../models/MenuItem.js')).default;
  Order = (await import('../models/Order.js')).default;
  Table = (await import('../models/Table.js')).default;
  TableSession = (await import('../models/TableSession.js')).default;
  Ingredient = (await import('../models/Ingredient.js')).default;
  Recipe = (await import('../models/Recipe.js')).default;
  PackagingRule = (await import('../models/PackagingRule.js')).default;
  IngredientV2 = (await import('../models/v2/Ingredient.js')).default;
  RecipeV2 = (await import('../models/v2/Recipe.js')).default;
  StockLogV2 = (await import('../models/v2/StockLog.js')).default;
  InventoryAlert = (await import('../models/InventoryAlert.js')).default;
  Notification = (await import('../models/Notification.js')).default;
  PrintJob = (await import('../models/PrintJob.js')).default;

  ({ createOrder, createManualOrder, cancelOrder, voidOrderItem } = await import('./order.controller.js'));
  ({ restoreOrderStock: approvalRestoreOrderStock } = await import('./orderApproval.controller.js'));
  ledger = await import('../services/v2/stockLedger.service.js');
  router = await import('../services/v2/stockRouter.js');

  await Order.init();
  await MenuItem.init();
});

after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await Promise.all([
    Restaurant.deleteMany({}), MenuItem.deleteMany({}), Order.deleteMany({}),
    Table.deleteMany({}), TableSession.deleteMany({}),
    Ingredient.deleteMany({}), Recipe.deleteMany({}), PackagingRule.deleteMany({}),
    IngredientV2.deleteMany({}), RecipeV2.deleteMany({}), StockLogV2.deleteMany({}),
    InventoryAlert.deleteMany({}), Notification.deleteMany({}), PrintJob.deleteMany({}),
  ]);
  router.__clearFlagCache();
});

// ── punch: staff counter (createManualOrder) ───────────────────────────────

describe('punch — createManualOrder', () => {
  it('(a) a legacy outlet runs the legacy per-dish counter AND the legacy engine', async () => {
    const o = await seedOutlet({ v2: false });
    const io = recordingIo();

    await punchManual({ ...o, io });

    // The per-dish sold-out counter is the legacy mechanism — it must still run.
    assert.equal(await soldOutCounter(o.dosa._id), 3, 'stockRemaining must drop by the punched qty');
    // One broadcast, to two rooms: the dashboard's and the kitchen board's.
    // menu:stock_update is one of the four events a paired screen consumes, so
    // emitToBoards mirrors it into kds:<rid> as well (sockets/rooms.js).
    const stockEmits = io.emitted('menu:stock_update');
    assert.deepEqual(
      stockEmits.map((e) => e.room).sort(),
      [`kds:${o.rest._id}`, `restaurant:${o.rest._id}`],
      'the sold-out counter must reach the dashboard and the board, and nowhere else',
    );
    assert.equal(stockEmits[0].payload.menuItemId, String(o.dosa._id));
    assert.equal(stockEmits[0].payload.stockRemaining, 3);

    // Recipe + packaging both go through the legacy engine.
    assert.equal(await legacyStock(o.batter._id), 4.8, 'legacy recipe stock must move');
    assert.equal(await legacyStock(o.box._id), 9, 'legacy packaging must move');
    assert.equal(await v2Stock(o.batterV2._id), 5, 'v2 stock must not move for a legacy outlet');
  });

  it('(b) a v2 outlet runs the v2 engine and NOT the legacy per-dish counter', async () => {
    const o = await seedOutlet({ v2: true });
    const io = recordingIo();

    await punchManual({ ...o, io });

    assert.equal(await v2Stock(o.batterV2._id), 4.8, 'v2 stock must move');
    // On v2 the rule engine owns sold-out; running the legacy counter too would
    // be the two-owners bug.
    assert.equal(await soldOutCounter(o.dosa._id), 5, 'stockRemaining must NOT move on v2');
    assert.equal(io.emitted('menu:stock_update').length, 0, 'no legacy sold-out broadcast on v2');
    assert.equal(await legacyStock(o.batter._id), 5, 'legacy stock must not move for a v2 outlet');
    assert.equal(await legacyStock(o.box._id), 10, 'legacy packaging must not move for a v2 outlet');
  });
});

// ── punch: customer PWA (createOrder) ──────────────────────────────────────

describe('punch — createOrder', () => {
  it('(c) a legacy outlet runs the legacy per-dish counter AND the legacy engine', async () => {
    const o = await seedOutlet({ v2: false });
    const io = recordingIo();

    await punchPwa({ ...o, io });

    assert.equal(await soldOutCounter(o.dosa._id), 3, 'stockRemaining must drop by the punched qty');
    const stockEmits = io.emitted('menu:stock_update');
    assert.deepEqual(
      stockEmits.map((e) => e.room).sort(),
      [`kds:${o.rest._id}`, `restaurant:${o.rest._id}`],
      'the sold-out counter must reach the dashboard and the board, and nowhere else',
    );
    assert.equal(stockEmits[0].payload.menuItemId, String(o.dosa._id));

    assert.equal(await legacyStock(o.batter._id), 4.8, 'legacy recipe stock must move');
    assert.equal(await legacyStock(o.box._id), 9, 'legacy packaging must move');
    assert.equal(await v2Stock(o.batterV2._id), 5, 'v2 stock must not move for a legacy outlet');
  });

  it('(d) a v2 outlet runs the v2 engine and NOT the legacy per-dish counter', async () => {
    const o = await seedOutlet({ v2: true });
    const io = recordingIo();

    await punchPwa({ ...o, io });

    assert.equal(await v2Stock(o.batterV2._id), 4.8, 'v2 stock must move');
    assert.equal(await soldOutCounter(o.dosa._id), 5, 'stockRemaining must NOT move on v2');
    assert.equal(io.emitted('menu:stock_update').length, 0, 'no legacy sold-out broadcast on v2');
    assert.equal(await legacyStock(o.batter._id), 5, 'legacy stock must not move for a v2 outlet');
    assert.equal(await legacyStock(o.box._id), 10, 'legacy packaging must not move for a v2 outlet');
  });
});

// ── cancel ─────────────────────────────────────────────────────────────────

describe('cancel — cancelOrder', () => {
  async function cancel(rest, orderId, io) {
    const req = mockReq({ restaurantId: rest._id, io, params: { orderId: String(orderId) }, body: { reason: 'test' } });
    return drive(cancelOrder, req, mockRes());
  }

  it('(e) a legacy outlet gives stock back through the legacy engine, packaging included', async () => {
    const o = await seedOutlet({ v2: false });
    const io = recordingIo();
    const punched = await punchPwa({ ...o, io });

    const res = await cancel(o.rest, punched.body._id, io);
    assert.equal(res.statusCode, 200);
    assert.equal(await legacyStock(o.batter._id), 5, 'legacy recipe stock must come back');
    assert.equal(await legacyStock(o.box._id), 10, 'a full cancel restores packaging too');
    assert.equal(await v2Stock(o.batterV2._id), 5, 'v2 stock must stay put');
  });

  it('(f) a v2 outlet gives stock back through the v2 engine', async () => {
    const o = await seedOutlet({ v2: true });
    const io = recordingIo();
    const punched = await punchPwa({ ...o, io });
    assert.equal(await v2Stock(o.batterV2._id), 4.8);

    const res = await cancel(o.rest, punched.body._id, io);
    assert.equal(res.statusCode, 200);
    assert.equal(await v2Stock(o.batterV2._id), 5, 'v2 stock must come back');
    assert.equal(await legacyStock(o.batter._id), 5, 'legacy stock must stay put');
  });

  it('(g) a v2 stock failure must not abort a cancel that already happened', async () => {
    const o = await seedOutlet({ v2: true });
    const io = recordingIo();
    const punched = await punchPwa({ ...o, io });
    const orderId = punched.body._id;
    const sessionId = punched.body.sessionId;
    assert.ok(sessionId, 'the PWA punch should have opened a table session');

    // The v2 engine rethrows on purpose. Break the ledger write underneath it so
    // routeOrderRestore genuinely throws, exactly as it would in production.
    const realInsertMany = StockLogV2.insertMany;
    StockLogV2.insertMany = async () => { throw new Error('ledger write failed'); };
    let res;
    try {
      res = await cancel(o.rest, orderId, io);
    } finally {
      StockLogV2.insertMany = realInsertMany;
    }

    assert.equal(res.statusCode, 200, 'a stock failure must not 500 a cancel that is already committed');

    // Everything AFTER the restore must still have run.
    const fresh = await Order.findById(orderId).lean();
    assert.equal(fresh.status, 'cancelled');
    assert.ok(io.emitted('order:updated').length >= 1, 'step 7: the cancel must still be broadcast');
    const session = await TableSession.findById(sessionId).lean();
    assert.ok(session.endedAt, 'step 8: the spot must still be freed, or the table stays occupied forever');

    // Nothing is hidden by catching — the durable record was written first.
    const alerts = await InventoryAlert.find({ restaurantId: o.rest._id, alertType: 'stock_apply_failed' }).lean();
    assert.ok(alerts.length >= 1, 'the failure must still be visible as an InventoryAlert');
  });
});

// ── punch: a stock failure must not cost the bill or the KOT ───────────────

describe('punch — a v2 stock failure is not fatal to the order', () => {
  it('(h) createOrder still prints the bill and the KOT when the v2 engine throws', async () => {
    const o = await seedOutlet({ v2: true, printerType: 'agent' });
    const io = recordingIo();

    const realInsertMany = StockLogV2.insertMany;
    StockLogV2.insertMany = async () => { throw new Error('ledger write failed'); };
    let res;
    try {
      res = await punchPwa({ ...o, io });
    } finally {
      StockLogV2.insertMany = realInsertMany;
    }

    assert.equal(res.statusCode, 201);
    const jobs = await PrintJob.find({ restaurantId: o.rest._id }).lean();
    assert.ok(jobs.some((j) => j.type === 'receipt'), 'the bill must still be queued');
    assert.ok(jobs.some((j) => j.type === 'kot'), 'the KOT must still be queued');
    const notifs = await Notification.countDocuments({ restaurantId: o.rest._id, type: 'pwa_order' });
    assert.equal(notifs, 1, 'the punch notification must still be raised');
    const alerts = await InventoryAlert.countDocuments({ restaurantId: o.rest._id, alertType: 'stock_apply_failed' });
    assert.ok(alerts >= 1, 'and the stock failure must still be recorded');
  });

  it('(i) createManualOrder still finishes its deferred work when the v2 engine throws', async () => {
    const o = await seedOutlet({ v2: true, printerType: 'agent' });
    const io = recordingIo();

    const realInsertMany = StockLogV2.insertMany;
    StockLogV2.insertMany = async () => { throw new Error('ledger write failed'); };
    let res;
    try {
      res = await punchManual({ ...o, io });
    } finally {
      StockLogV2.insertMany = realInsertMany;
    }

    assert.equal(res.statusCode, 201);
    // createManualOrder prints the KOT + bill BEFORE responding, so those are
    // never at risk here; the notification is what sits after the stock call.
    const notifs = await Notification.countDocuments({ restaurantId: o.rest._id, type: 'order_punched' });
    assert.equal(notifs, 1, 'the punch notification must still be raised');
    const alerts = await InventoryAlert.countDocuments({ restaurantId: o.rest._id, alertType: 'stock_apply_failed' });
    assert.ok(alerts >= 1, 'and the stock failure must still be recorded');
  });
});

// ── per-item void ──────────────────────────────────────────────────────────

describe('void — voidOrderItem', () => {
  it('(j) a legacy void gives back recipe stock but NOT the bill packaging', async () => {
    const o = await seedOutlet({ v2: false });
    const io = recordingIo();
    const punched = await punchManual({ ...o, io, qty: 1 });
    assert.equal(await legacyStock(o.batter._id), 4.9);
    assert.equal(await legacyStock(o.box._id), 9);

    const order = await Order.findById(punched.body._id);
    const req = mockReq({
      restaurantId: o.rest._id, io,
      params: { orderId: String(order._id), itemId: String(order.items[0]._id) },
      body: { reason: 'cancelled' },
    });
    const res = await drive(voidOrderItem, req, mockRes());
    assert.equal(res.statusCode, 200);

    assert.equal(await legacyStock(o.batter._id), 5, 'recipe stock comes back');
    assert.equal(
      await legacyStock(o.box._id), 9,
      'the bill still exists, so its packaging must NOT be restored by a per-item void',
    );
  });

  it('(k) a v2 void gives back v2 stock', async () => {
    const o = await seedOutlet({ v2: true });
    const io = recordingIo();
    const punched = await punchManual({ ...o, io, qty: 1 });
    assert.equal(await v2Stock(o.batterV2._id), 4.9);

    const order = await Order.findById(punched.body._id);
    const req = mockReq({
      restaurantId: o.rest._id, io,
      params: { orderId: String(order._id), itemId: String(order.items[0]._id) },
      body: { reason: 'cancelled' },
    });
    const res = await drive(voidOrderItem, req, mockRes());
    assert.equal(res.statusCode, 200);
    assert.equal(await v2Stock(o.batterV2._id), 5, 'v2 stock comes back');
    assert.equal(await legacyStock(o.batter._id), 5, 'legacy stock stays put');
  });

  it('(n) two voids on ONE order both restore — the whole-order claim must not reach here', async () => {
    // A whole-order restore (cancel / reject / Dyno 6) is claimed once per bill,
    // because a bill can die more than once. A per-item void is the opposite: one
    // bill legitimately restores many times, once per line. Applying the claim
    // here would silence every void after the first and leave the stock short.
    const o = await seedOutlet({ v2: true });
    const io = recordingIo();
    const punchReq = mockReq({
      restaurantId: o.rest._id, io,
      body: {
        orderType: 'counter',
        items: [
          { menuItemId: String(o.dosa._id), quantity: 1, price: 90, instructions: 'no chutney' },
          { menuItemId: String(o.dosa._id), quantity: 1, price: 90, instructions: 'extra crisp' },
        ],
      },
    });
    const punched = await drive(createManualOrder, punchReq, mockRes());
    assert.equal(punched.statusCode, 201, `punch failed: ${JSON.stringify(punched.body)}`);
    await punched.punchSideEffects;
    assert.equal(await v2Stock(o.batterV2._id), 4.8, 'two dosas out');

    const order = await Order.findById(punched.body._id);
    assert.equal(order.items.length, 2, 'two separate lines, so two independent voids');

    for (const item of order.items) {
      const res = await drive(voidOrderItem, mockReq({
        restaurantId: o.rest._id, io,
        params: { orderId: String(order._id), itemId: String(item._id) },
        body: { reason: 'cancelled' },
      }), mockRes());
      assert.equal(res.statusCode, 200);
    }

    // Rounded: two 0.1 kg restores off 4.8 land on 4.999999999999999 in float.
    assert.equal(Math.round((await v2Stock(o.batterV2._id)) * 1e6) / 1e6, 5,
      'both voids restore — the second is not swallowed by a once-per-bill claim');
  });
});

// ── approval reject ────────────────────────────────────────────────────────

describe('reject — orderApproval.restoreOrderStock', () => {
  it('(l) a legacy outlet restores through the legacy engine', async () => {
    const o = await seedOutlet({ v2: false });
    const io = recordingIo();
    const punched = await punchManual({ ...o, io });
    const order = await Order.findById(punched.body._id);

    await approvalRestoreOrderStock(order, String(o.rest._id), {});
    assert.equal(await legacyStock(o.batter._id), 5, 'legacy recipe stock comes back');
    assert.equal(await legacyStock(o.box._id), 10, 'a rejected order restores its packaging too');
    assert.equal(await v2Stock(o.batterV2._id), 5, 'v2 stock stays put');
  });

  it('(m) a v2 outlet restores through the v2 engine', async () => {
    const o = await seedOutlet({ v2: true });
    const io = recordingIo();
    const punched = await punchManual({ ...o, io });
    const order = await Order.findById(punched.body._id);
    assert.equal(await v2Stock(o.batterV2._id), 4.8);

    await approvalRestoreOrderStock(order, String(o.rest._id), {});
    assert.equal(await v2Stock(o.batterV2._id), 5, 'v2 stock comes back');
    assert.equal(await legacyStock(o.batter._id), 5, 'legacy stock stays put');
  });
});
