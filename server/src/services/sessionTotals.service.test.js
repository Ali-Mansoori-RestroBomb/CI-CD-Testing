/**
 * A table's rounds are separate Orders but ONE bill, so GST is charged once over
 * the whole session. Taxed per round instead, two ₹10 rounds come to ₹11 + ₹11 =
 * ₹22 while the customer's bill says ₹21 — and the Orders page, orders summary
 * and revenue rollups all add the rounds, so they showed the ₹22.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('resyncSessionOrderTotals', () => {
  let mongod, Order, TableSession, resync, computeSessionBill;
  let rid, sessionId;

  before(async () => {
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Order = (await import('../models/Order.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    ({ resyncSessionOrderTotals: resync } = await import('./sessionTotals.service.js'));
    ({ computeSessionBill } = await import('./sessionBill.service.js'));
    await Order.init();
  });

  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Order.deleteMany({}), TableSession.deleteMany({})]);
    rid = new mongoose.Types.ObjectId();
    seq = 0;
    const s = await TableSession.create({ restaurantId: rid, tableId: new mongoose.Types.ObjectId(), status: 'open', endedAt: null });
    sessionId = s._id;
  });

  // Explicit orderNumber: the pre-save hook generates one per document, and
  // creating several at once races on the (restaurantId, orderNumber) unique index.
  let seq = 0;
  const round = (price, over = {}) => ({
    restaurantId: rid, sessionId, orderType: 'dine_in', tableType: 'dine_in', tableNumber: 1,
    orderNumber: `T-${String(++seq).padStart(4, '0')}`,
    status: 'served', subtotal: price, total: Math.round(price * 1.05), // taxed per round, as the punch does
    items: [{ name: 'Item', quantity: 1, price }], ...over,
  });

  test('the rounds sum EXACTLY to the one session bill, not to per-round tax', async () => {
    await Order.create([round(10), round(10)]);

    const before = await Order.find({ sessionId }).select('total').lean();
    assert.equal(before.reduce((s, o) => s + o.total, 0), 22, 'per-round tax overcharges by ₹1');

    await resync(rid, sessionId, 5);

    const after = await Order.find({ sessionId }).select('total').lean();
    const sum = Math.round(after.reduce((s, o) => s + o.total, 0) * 100) / 100;
    assert.equal(sum, 21, 'rounds now sum to the bill the customer pays');
  });

  test('matches computeSessionBill over the same rounds, for any split', async () => {
    await Order.create([round(95), round(95), round(95)]);
    const orders = await Order.find({ sessionId }).lean();
    const bill = computeSessionBill({}, orders, 5);

    await resync(rid, sessionId, 5);

    const after = await Order.find({ sessionId }).select('total').lean();
    const sum = Math.round(after.reduce((s, o) => s + o.total, 0) * 100) / 100;
    assert.equal(sum, bill.grandTotal);
  });

  test('cancelled rounds contribute nothing', async () => {
    await Order.create([round(100), round(500, { status: 'cancelled' })]);
    await resync(rid, sessionId, 5);
    const live = await Order.findOne({ sessionId, status: 'served' }).lean();
    const dead = await Order.findOne({ sessionId, status: 'cancelled' }).lean();
    assert.equal(live.total, 105, 'only the live round is billed');
    assert.equal(dead.total, 525, 'a cancelled round is left untouched');
  });

  test('is a no-op without GST — rounds still sum to the untaxed bill', async () => {
    await Order.create([round(10, { total: 10 }), round(10, { total: 10 })]);
    await resync(rid, sessionId, 0);
    const after = await Order.find({ sessionId }).select('total').lean();
    assert.equal(after.reduce((s, o) => s + o.total, 0), 20);
  });

  test('returns null when there is nothing to bill', async () => {
    assert.equal(await resync(rid, null, 5), null);
    assert.equal(await resync(rid, sessionId, 5), null, 'empty session');
  });
});
