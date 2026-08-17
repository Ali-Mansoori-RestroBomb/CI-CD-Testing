/**
 * The backfill rewrites live money, so its selection rules are pinned here:
 * only untaxed rows move, taxed rows are left alone (re-runnable), and anything
 * it cannot explain is reported rather than overwritten.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('backfill-order-gst', () => {
  let mongoServer, Restaurant, Order, backfill, restaurant;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    ({ backfill } = await import('./backfill-order-gst.js'));
    await Order.init();
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Order.deleteMany({})]);
    restaurant = await Restaurant.create({
      name: 'Backfill Cafe',
      slug: 'backfill-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { gstRatePercent: 5, timezone: 'Asia/Kolkata' },
    });
  });

  const mkOrder = (over = {}) => Order.create({
    restaurantId: restaurant._id,
    orderType: 'counter',
    tableType: 'counter',
    items: [{ name: 'Coffee', quantity: 1, price: 100 }],
    subtotal: 100,
    total: 100,
    status: 'served',
    ...over,
  });

  const run = (opts = {}) => backfill({ restaurantId: restaurant._id.toString(), ...opts });

  test('dry run reports the change but writes nothing', async () => {
    const o = await mkOrder();
    const stats = await run({ apply: false });
    assert.equal(stats.updated, 1);
    const after = await Order.findById(o._id).lean();
    assert.equal(after.total, 100, 'dry run must not write');
  });

  test('--apply taxes an untaxed counter order', async () => {
    const o = await mkOrder();
    await run({ apply: true, outPath: '/tmp/gst-rollback-test.json' });
    const after = await Order.findById(o._id).lean();
    assert.equal(after.total, 105);
  });

  test('is idempotent — a second run changes nothing', async () => {
    const o = await mkOrder();
    await run({ apply: true, outPath: '/tmp/gst-rollback-test.json' });
    const stats = await run({ apply: true, outPath: '/tmp/gst-rollback-test2.json' });
    assert.equal(stats.updated, 0, 'already-taxed rows must not be taxed twice');
    assert.equal(stats.alreadyTaxed, 1);
    const after = await Order.findById(o._id).lean();
    assert.equal(after.total, 105);
  });

  test('leaves cancelled and internal orders alone', async () => {
    const cancelled = await mkOrder({ status: 'cancelled' });
    const internal = await mkOrder({ total: 0, subtotal: 0, internal: { isInternal: true, reason: 'staff_meal' } });
    const stats = await run({ apply: true, outPath: '/tmp/gst-rollback-test3.json' });
    assert.equal(stats.updated, 0);
    assert.equal((await Order.findById(cancelled._id).lean()).total, 100);
    assert.equal((await Order.findById(internal._id).lean()).total, 0);
  });

  test('reports an unexplainable total instead of overwriting it', async () => {
    const odd = await mkOrder({ total: 77 }); // neither 100 (untaxed) nor 105 (taxed)
    const stats = await run({ apply: true, outPath: '/tmp/gst-rollback-test4.json' });
    assert.equal(stats.ambiguous, 1);
    assert.equal(stats.updated, 0);
    assert.equal((await Order.findById(odd._id).lean()).total, 77, 'ambiguous rows stay untouched');
  });

  test('does nothing when the outlet has GST turned off', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'settings.gstRatePercent': 0 } });
    const o = await mkOrder();
    const stats = await run({ apply: true, outPath: '/tmp/gst-rollback-test5.json' });
    assert.equal(stats.updated, 0);
    assert.equal((await Order.findById(o._id).lean()).total, 100);
  });

  test('keeps the delivery fee outside the taxable base', async () => {
    const o = await mkOrder({ orderType: 'delivery', deliveryCharge: 40, total: 140 });
    await run({ apply: true, outPath: '/tmp/gst-rollback-test6.json' });
    const after = await Order.findById(o._id).lean();
    assert.equal(after.total, 145, '100 + 5% GST + 40 delivery');
  });
});
