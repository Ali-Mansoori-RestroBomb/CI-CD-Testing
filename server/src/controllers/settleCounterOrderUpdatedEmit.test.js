// F2 (final review, I-2): settleCounterOrder never emitted a socket event —
// other tills' SpotMap/TableMap lanes only learned a counter/takeaway order was
// paid via the 30s fallback poll. This mirrors markBillDoneTableUpdatedEmit's
// approach: settle with a fake io that records emits, and assert the staff
// boards hear `order:updated` with the settled order's payment status.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Order, Restaurant, settleCounterOrder;

describe('settleCounterOrder emits order:updated to staff boards', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../models/Order.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ settleCounterOrder } = await import('./order.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => {
    await Promise.all([Order.deleteMany({}), Restaurant.deleteMany({})]);
  });

  function res() {
    return {
      code: 200, body: null,
      status(c) { this.code = c; return this; },
      json(b) { this.body = b; return this; },
    };
  }

  function mockIo() {
    const emitted = [];
    return {
      emitted,
      to(room) {
        return { emit: (event, payload) => emitted.push({ room, event, payload }) };
      },
      of() {
        return { to: () => ({ emit: () => {} }) };
      },
    };
  }

  async function seed({ paymentStatus = null } = {}) {
    const r = await Restaurant.create({
      name: 'Counter Emit Cafe',
      slug: 'counter-emit-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '9999999999', passwordHash: 'h' },
      settings: { printerType: 'none', gstRatePercent: 5 },
    });
    const orderDoc = {
      restaurantId: r._id,
      orderType: 'counter',
      tableType: 'counter',
      status: 'received',
      orderNumber: 'ORD-1',
      items: [{ name: 'Chai', price: 30, quantity: 2, originalPrice: 30 }],
      charges: [],
    };
    if (paymentStatus === 'paid') {
      orderDoc.payment = { status: 'paid', method: 'cash', paidAt: new Date(), amount: 63 };
      orderDoc.paymentMethod = 'cash';
    }
    const o = await Order.create(orderDoc);
    return { r, o };
  }

  test('settle emits order:updated to staff boards with the order id and paid status', async () => {
    const { r, o } = await seed();
    const io = mockIo();
    const req = {
      params: { restaurantId: r._id.toString(), orderId: o._id.toString() },
      body: { paymentMethod: 'cash' },
      user: { id: r._id.toString(), restaurantId: r._id.toString(), name: 'Owner', role: 'owner' },
      app: { get: () => io },
    };
    const out = res();
    await settleCounterOrder(req, out, (e) => { if (e) throw e; });
    assert.equal(out.code, 200, JSON.stringify(out.body));
    await out.settleSideEffects;
    // The order:updated emit is deliberately fire-and-forget (not gated on
    // print/e-bill) and does its own DB round-trip (queue position), so poll
    // with real macrotask ticks rather than microtasks/setImmediate.
    for (let i = 0; i < 50 && io.emitted.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 20));
    }

    const updated = io.emitted.find((e) => e.event === 'order:updated');
    assert.ok(updated, 'expected an order:updated emit — none was fired');
    assert.equal(updated.room, `restaurant:${r._id}`);
    assert.equal(updated.payload._id?.toString?.() ?? updated.payload._id, o._id.toString());
    assert.equal(updated.payload.payment?.status, 'paid');
  });

  test('the 409 already-settled path emits nothing', async () => {
    const { r, o } = await seed({ paymentStatus: 'paid' });
    const io = mockIo();
    const req = {
      params: { restaurantId: r._id.toString(), orderId: o._id.toString() },
      body: { paymentMethod: 'cash' },
      user: { id: r._id.toString(), restaurantId: r._id.toString(), name: 'Owner', role: 'owner' },
      app: { get: () => io },
    };
    const out = res();
    await settleCounterOrder(req, out, (e) => { if (e) throw e; });
    assert.equal(out.code, 409, JSON.stringify(out.body));

    assert.equal(io.emitted.length, 0, 'expected no socket emits on the already-settled path');
  });
});
