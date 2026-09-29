/**
 * PERF-001 regression coverage: computeNextOrderNumber (Order.js) switched from
 * a MAX-scan over every historical order to an atomic per-restaurant counter
 * (OrderNumberCounter). Covers:
 *   - sequential numbering for a brand-new restaurant (counter starts at 1)
 *   - seeding from a restaurant's pre-existing legacy ORD-#### orders (numbering
 *     must continue from the historical max, never restart at 1 and collide)
 *   - concurrent creates never produce a duplicate orderNumber (the race the
 *     old MAX+1 scan was exposed to)
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('Order.js — computeNextOrderNumber via OrderNumberCounter', () => {
  let mongoServer, Order, OrderNumberCounter;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('./Order.js')).default;
    OrderNumberCounter = (await import('./OrderNumberCounter.js')).default;
    await Order.init();
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([Order.deleteMany({}), OrderNumberCounter.deleteMany({})]);
  });

  test('brand-new restaurant: orders number sequentially from ORD-0001', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const o1 = await Order.create({ restaurantId, orderType: 'counter' });
    const o2 = await Order.create({ restaurantId, orderType: 'counter' });
    const o3 = await Order.create({ restaurantId, orderType: 'counter' });
    assert.equal(o1.orderNumber, 'ORD-0001');
    assert.equal(o2.orderNumber, 'ORD-0002');
    assert.equal(o3.orderNumber, 'ORD-0003');

    const counter = await OrderNumberCounter.findOne({ restaurantId }).lean();
    assert.equal(counter.seq, 3);
  });

  test('seeds from an existing restaurant\'s legacy max instead of restarting at 1', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    // Simulate pre-migration orders: orderNumber supplied explicitly, so the
    // pre-save hook (isNew && !orderNumber) leaves it untouched — no counter
    // doc gets created by these.
    await Order.create({ restaurantId, orderType: 'counter', orderNumber: 'ORD-0005' });
    await Order.create({ restaurantId, orderType: 'counter', orderNumber: 'ORD-0012' });
    assert.equal(await OrderNumberCounter.countDocuments({ restaurantId }), 0);

    const next = await Order.create({ restaurantId, orderType: 'counter' });
    assert.equal(next.orderNumber, 'ORD-0013');

    const counter = await OrderNumberCounter.findOne({ restaurantId }).lean();
    assert.equal(counter.seq, 13);

    const after = await Order.create({ restaurantId, orderType: 'counter' });
    assert.equal(after.orderNumber, 'ORD-0014');
  });

  test('concurrent creates for the same restaurant never collide on orderNumber', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const N = 20;
    const orders = await Promise.all(
      Array.from({ length: N }, () => Order.create({ restaurantId, orderType: 'counter' }))
    );
    const numbers = orders.map((o) => o.orderNumber);
    assert.equal(new Set(numbers).size, N, `expected ${N} unique order numbers, got ${new Set(numbers).size}`);

    const counter = await OrderNumberCounter.findOne({ restaurantId }).lean();
    assert.equal(counter.seq, N);
  });

  test('different restaurants get independent counters starting at 1', async () => {
    const rA = new mongoose.Types.ObjectId();
    const rB = new mongoose.Types.ObjectId();
    const oA = await Order.create({ restaurantId: rA, orderType: 'counter' });
    const oB = await Order.create({ restaurantId: rB, orderType: 'counter' });
    assert.equal(oA.orderNumber, 'ORD-0001');
    assert.equal(oB.orderNumber, 'ORD-0001');
  });
});
