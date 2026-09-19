// Perf Batch A2: every way the app writes the board's models must invalidate
// shared reads for that restaurant — otherwise a till could be handed the
// pre-punch answer by the very refetch the punch's socket event triggers.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { readVersion, _resetReadCoalescer } from '../../services/readCoalescer.js';

let mongoServer, Order, TableSession, Table, WaitlistEntry;
const R1 = new mongoose.Types.ObjectId();
const R2 = new mongoose.Types.ObjectId();

function orderDoc(rid, extra = {}) {
  return {
    restaurantId: rid,
    orderType: 'counter',
    orderNumber: `ORD-${Math.floor(Math.random() * 1e6)}`,
    items: [{ name: 'Tea', price: 10, quantity: 1 }],
    total: 10,
    ...extra,
  };
}

describe('readCacheInvalidation plugin', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../Order.js')).default;
    TableSession = (await import('../TableSession.js')).default;
    Table = (await import('../Table.js')).default;
    WaitlistEntry = (await import('../WaitlistEntry.js')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => {
    await Order.deleteMany({});
    _resetReadCoalescer({ disabled: false });
  });

  async function changes(fn) {
    const before1 = readVersion(R1);
    const before2 = readVersion(R2);
    await fn();
    return { r1: readVersion(R1) !== before1, r2: readVersion(R2) !== before2 };
  }

  test('Order.create bumps only its restaurant', async () => {
    const c = await changes(() => Order.create(orderDoc(R1)));
    assert.deepEqual(c, { r1: true, r2: false });
  });

  test('doc.save() on an existing order bumps its restaurant', async () => {
    const o = await Order.create(orderDoc(R1));
    const c = await changes(async () => { o.status = 'preparing'; await o.save(); });
    assert.deepEqual(c, { r1: true, r2: false });
  });

  test('updateOne / updateMany with restaurantId in the filter bump only that restaurant', async () => {
    await Order.create(orderDoc(R1));
    let c = await changes(() => Order.updateOne({ restaurantId: R1 }, { $set: { status: 'ready' } }));
    assert.deepEqual(c, { r1: true, r2: false });
    c = await changes(() => Order.updateMany({ restaurantId: String(R1) }, { $set: { status: 'served' } }));
    assert.deepEqual(c, { r1: true, r2: false });
  });

  test('updateOne by _id alone bumps every restaurant', async () => {
    const o = await Order.create(orderDoc(R1));
    const c = await changes(() => Order.updateOne({ _id: o._id }, { $set: { status: 'ready' } }));
    assert.deepEqual(c, { r1: true, r2: true });
  });

  test('findOneAndUpdate by _id bumps just the returned document\'s restaurant', async () => {
    const o = await Order.create(orderDoc(R1));
    const c = await changes(() => Order.findOneAndUpdate({ _id: o._id }, { $set: { status: 'ready' } }, { new: true }));
    assert.deepEqual(c, { r1: true, r2: false });
  });

  test('findByIdAndUpdate / findByIdAndDelete bump the document\'s restaurant', async () => {
    const o = await Order.create(orderDoc(R2));
    let c = await changes(() => Order.findByIdAndUpdate(o._id, { $set: { status: 'ready' } }));
    assert.deepEqual(c, { r1: false, r2: true });
    c = await changes(() => Order.findByIdAndDelete(o._id));
    assert.deepEqual(c, { r1: false, r2: true });
  });

  test('deleteMany with an operator restaurantId filter bumps every restaurant', async () => {
    const c = await changes(() => Order.deleteMany({ restaurantId: { $in: [R1, R2] } }));
    assert.deepEqual(c, { r1: true, r2: true });
  });

  // Mongoose also runs QUERY middleware for these (filter `{ _id }` only), so
  // other restaurants may be bumped too — over-invalidation is safe; missing
  // the document's own restaurant is not.
  test('doc.updateOne() and doc.deleteOne() bump the document\'s restaurant', async () => {
    const o = await Order.create(orderDoc(R1));
    let c = await changes(() => o.updateOne({ $set: { status: 'ready' } }));
    assert.equal(c.r1, true);
    c = await changes(() => o.deleteOne());
    assert.equal(c.r1, true);
  });

  test('insertMany bumps each restaurant it inserted into', async () => {
    const c = await changes(() => Order.insertMany([orderDoc(R1), orderDoc(R1)]));
    assert.deepEqual(c, { r1: true, r2: false });
  });

  test('bulkWrite bumps every restaurant', async () => {
    const o = await Order.create(orderDoc(R1));
    const c = await changes(() => Order.bulkWrite([{ updateOne: { filter: { _id: o._id }, update: { $set: { status: 'ready' } } } }]));
    assert.deepEqual(c, { r1: true, r2: true });
  });

  test('TableSession, Table and WaitlistEntry writes invalidate too', async () => {
    const tableId = new mongoose.Types.ObjectId();
    let c = await changes(() => TableSession.updateOne({ restaurantId: R1, tableId, endedAt: null }, { $set: { startedAt: new Date() } }, { upsert: true }));
    assert.equal(c.r1, true, 'TableSession');
    c = await changes(() => Table.updateOne({ restaurantId: R1, tableNumber: 99 }, { $set: { label: 'T99' } }));
    assert.equal(c.r1, true, 'Table');
    c = await changes(() => WaitlistEntry.updateMany({ restaurantId: R1 }, { $set: { status: 'seated' } }));
    assert.equal(c.r1, true, 'WaitlistEntry');
  });

  // The review's I1: these run on nearly every punch. With only `{ _id }` in the
  // filter each one cleared EVERY restaurant's shared reads (~1/s at peak).
  test('hot-path helpers scope their bump to the session\'s restaurant', async () => {
    const { touchSessionActivityById } = await import('../../services/tableSessionActivity.service.js');
    const { finalizeFirstCheck } = await import('../../services/checkNumber.service.js');
    const s = await TableSession.create({ restaurantId: R1, tableId: new mongoose.Types.ObjectId() });
    let c = await changes(() => touchSessionActivityById(s._id, s.restaurantId));
    assert.deepEqual(c, { r1: true, r2: false }, 'touchSessionActivityById');
    c = await changes(() => finalizeFirstCheck(s, { orderNumber: 'ORD-1', tokenNumber: 1, tokenMintedAt: new Date() }));
    assert.deepEqual(c, { r1: true, r2: false }, 'finalizeFirstCheck');
    const reloaded = await TableSession.findById(s._id).lean();
    assert.equal(reloaded.checkNumber, 'ORD-1', 'the scoped filter still matched and wrote');
    assert.ok(reloaded.lastActivityAt, 'the scoped touch still matched and wrote');
  });

  test('touchSessionActivityById without a restaurant still works (bumps all)', async () => {
    const { touchSessionActivityById } = await import('../../services/tableSessionActivity.service.js');
    const s = await TableSession.create({ restaurantId: R2, tableId: new mongoose.Types.ObjectId() });
    const c = await changes(() => touchSessionActivityById(s._id));
    assert.deepEqual(c, { r1: true, r2: true });
    assert.ok((await TableSession.findById(s._id).lean()).lastActivityAt);
  });

  test('reads do not bump', async () => {
    await Order.create(orderDoc(R1));
    const c = await changes(async () => {
      await Order.find({ restaurantId: R1 }).lean();
      await Order.countDocuments({ restaurantId: R1 });
      await Order.findOne({ restaurantId: R1 });
    });
    assert.deepEqual(c, { r1: false, r2: false });
  });
});
