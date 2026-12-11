/**
 * TDD tests: gap-immune, concurrency-safe order-number generation.
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *   node --test src/models/__tests__/orderNumber.test.js
 */

import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongo;
let Order;

describe('Order number generation', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongo.getUri());
    Order = (await import('../Order.js')).default;
    // Ensure unique index is in place before tests run.
    await Order.init();
  });

  after(async () => {
    await mongoose.disconnect();
    await mongo.stop();
  });

  beforeEach(async () => {
    await Order.deleteMany({});
  });

  it('assigns ORD-0001 to the first order for a restaurant', async () => {
    const rid = new mongoose.Types.ObjectId();
    const o = await Order.create({ restaurantId: rid, orderType: 'dine_in', items: [] });
    assert.equal(o.orderNumber, 'ORD-0001');
  });

  it('assigns ORD-0002 to the second order for the same restaurant', async () => {
    const rid = new mongoose.Types.ObjectId();
    await Order.create({ restaurantId: rid, orderType: 'dine_in', items: [] });
    const o2 = await Order.create({ restaurantId: rid, orderType: 'dine_in', items: [] });
    assert.equal(o2.orderNumber, 'ORD-0002');
  });

  it('is gap-immune: uses max+1, not count+1', async () => {
    const rid = new mongoose.Types.ObjectId();
    // Create 5 orders: ORD-0001 … ORD-0005
    for (let i = 0; i < 5; i++) {
      await Order.create({ restaurantId: rid, orderType: 'dine_in', items: [] });
    }
    // Delete ORD-0001, ORD-0002, ORD-0003 — leaves ORD-0004 and ORD-0005.
    await Order.deleteMany({
      restaurantId: rid,
      orderNumber: { $in: ['ORD-0001', 'ORD-0002', 'ORD-0003'] },
    });
    // Remaining count is 2, so count+1 would wrongly give ORD-0003.
    // max+1 should give ORD-0006.
    const next = await Order.create({ restaurantId: rid, orderType: 'dine_in', items: [] });
    assert.equal(next.orderNumber, 'ORD-0006');
  });

  it('handles 5 concurrent creates for the same restaurant with distinct numbers', async () => {
    const rid = new mongoose.Types.ObjectId();
    const orders = await Promise.all(
      Array.from({ length: 5 }, () =>
        Order.create({ restaurantId: rid, orderType: 'dine_in', items: [] })
      )
    );
    const nums = orders.map((o) => o.orderNumber);
    const unique = new Set(nums);
    assert.equal(
      unique.size,
      5,
      `Expected 5 distinct order numbers but got: ${nums.sort().join(', ')}`
    );
  });

  it('handles 5 concurrent new Order().save() (controller path) with distinct numbers', async () => {
    // order.controller.js uses `new Order(data); await order.save()` — not
    // Order.create() — so the retry must live on the instance save method.
    const rid = new mongoose.Types.ObjectId();
    const orders = await Promise.all(
      Array.from({ length: 5 }, () =>
        new Order({ restaurantId: rid, orderType: 'dine_in', items: [] }).save()
      )
    );
    const nums = orders.map((o) => o.orderNumber);
    const unique = new Set(nums);
    assert.equal(
      unique.size,
      5,
      `Expected 5 distinct order numbers but got: ${nums.sort().join(', ')}`
    );
  });

  it('numbers two restaurants independently, both starting from ORD-0001', async () => {
    const rid1 = new mongoose.Types.ObjectId();
    const rid2 = new mongoose.Types.ObjectId();
    const o1 = await Order.create({ restaurantId: rid1, orderType: 'dine_in', items: [] });
    const o2 = await Order.create({ restaurantId: rid2, orderType: 'dine_in', items: [] });
    assert.equal(o1.orderNumber, 'ORD-0001');
    assert.equal(o2.orderNumber, 'ORD-0001');
  });
});
