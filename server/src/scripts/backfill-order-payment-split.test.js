import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, TableSession, Order, runBackfill;
const rid = new mongoose.Types.ObjectId();

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: TableSession } = await import('../models/TableSession.js'));
  ({ default: Order } = await import('../models/Order.js'));
  ({ runBackfill } = await import('./backfill-order-payment-split.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await Promise.all([TableSession.deleteMany({}), Order.deleteMany({})]); });

async function splitSession(splitRows) {
  const s = await TableSession.create({
    restaurantId: rid, tableId: new mongoose.Types.ObjectId(), status: 'closed',
    payment: { status: 'paid', method: 'manual', amount: splitRows.reduce((a, r) => a + r.amount, 0), split: splitRows },
  });
  return s;
}

describe('backfill-order-payment-split', () => {
  it('stamps the session split onto its orders, allocated by subtotal', async () => {
    // ₹247 split 100 cash + 147 upi, across two orders of subtotal 200 and 47.
    const s = await splitSession([{ method: 'cash', amount: 100 }, { method: 'upi', amount: 147 }]);
    const o1 = await Order.create({
      restaurantId: rid, sessionId: s._id, orderNumber: 'O1', orderType: 'dine_in', status: 'served',
      total: 200, paymentMethod: 'manual', items: [{ name: 'A', quantity: 1, price: 200 }],
    });
    const o2 = await Order.create({
      restaurantId: rid, sessionId: s._id, orderNumber: 'O2', orderType: 'dine_in', status: 'served',
      total: 47, paymentMethod: 'manual', items: [{ name: 'B', quantity: 1, price: 47 }],
    });

    const res = await runBackfill();
    assert.equal(res.sessionsBackfilled, 1);
    assert.equal(res.ordersBackfilled, 2);

    const r1 = await Order.findById(o1._id).lean();
    const r2 = await Order.findById(o2._id).lean();
    // Each order carries both methods; per-method totals across orders sum to the session split.
    const cash = (r1.payment.split.find((r) => r.method === 'cash').amount)
      + (r2.payment.split.find((r) => r.method === 'cash').amount);
    const upi = (r1.payment.split.find((r) => r.method === 'upi').amount)
      + (r2.payment.split.find((r) => r.method === 'upi').amount);
    assert.equal(Math.round(cash), 100, 'cash slices sum to 100');
    assert.equal(Math.round(upi), 147, 'upi slices sum to 147');
  });

  it('is idempotent — a second run backfills nothing', async () => {
    const s = await splitSession([{ method: 'cash', amount: 100 }, { method: 'upi', amount: 147 }]);
    await Order.create({
      restaurantId: rid, sessionId: s._id, orderNumber: 'O1', orderType: 'dine_in', status: 'served',
      total: 247, paymentMethod: 'manual', items: [{ name: 'A', quantity: 1, price: 247 }],
    });
    const first = await runBackfill();
    assert.equal(first.ordersBackfilled, 1);
    const second = await runBackfill();
    assert.equal(second.ordersBackfilled, 0, 'nothing left to do');
    assert.equal(second.sessionsSkipped, 1);
  });

  it('dry-run reports but writes nothing', async () => {
    const s = await splitSession([{ method: 'cash', amount: 50 }, { method: 'card', amount: 50 }]);
    const o = await Order.create({
      restaurantId: rid, sessionId: s._id, orderNumber: 'O1', orderType: 'dine_in', status: 'served',
      total: 100, paymentMethod: 'manual', items: [{ name: 'A', quantity: 1, price: 100 }],
    });
    const res = await runBackfill({ dryRun: true });
    assert.equal(res.ordersBackfilled, 1, 'reports the change');
    const reread = await Order.findById(o._id).lean();
    assert.ok(!reread.payment?.split || reread.payment.split.length < 2, 'but wrote nothing');
  });

  it('leaves non-split sessions and already-split orders untouched', async () => {
    // Single-method session (not a split) — must be skipped.
    const single = await TableSession.create({
      restaurantId: rid, tableId: new mongoose.Types.ObjectId(), status: 'closed',
      payment: { status: 'paid', method: 'cash', amount: 100, split: [{ method: 'cash', amount: 100 }] },
    });
    await Order.create({
      restaurantId: rid, sessionId: single._id, orderNumber: 'S1', orderType: 'dine_in', status: 'served',
      total: 100, paymentMethod: 'cash', items: [{ name: 'A', quantity: 1, price: 100 }],
    });
    // Counter-style order that already has a split — must be left as-is.
    const s = await splitSession([{ method: 'cash', amount: 60 }, { method: 'upi', amount: 40 }]);
    const already = await Order.create({
      restaurantId: rid, sessionId: s._id, orderNumber: 'C1', orderType: 'counter', status: 'served',
      total: 100, paymentMethod: 'manual',
      payment: { status: 'paid', split: [{ method: 'cash', amount: 60 }, { method: 'upi', amount: 40 }] },
      items: [{ name: 'A', quantity: 1, price: 100 }],
    });

    const res = await runBackfill();
    assert.equal(res.ordersBackfilled, 0, 'nothing to backfill');
    const r = await Order.findById(already._id).lean();
    assert.equal(r.payment.split.find((x) => x.method === 'cash').amount, 60, 'existing split preserved');
  });
});
