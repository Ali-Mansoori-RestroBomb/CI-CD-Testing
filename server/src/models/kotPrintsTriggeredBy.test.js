/**
 * The Paratha Point, 2026-09-11 ~23:07 IST: settling a bill failed with
 * "Order validation failed: kotPrints.2.triggeredBy: `reconcile` is not a
 * valid enum value for path `triggeredBy`" — a raw Mongoose error shown
 * straight to the owner on the Orders page, blocking the settle entirely.
 *
 * Root cause: kot.service.js writes kotPrints via `Order.findByIdAndUpdate`
 * with a bare `$push` (no `runValidators`), so the enum was never enforced
 * at write time — `triggeredBy: 'reconcile'` (order.controller.js:4272,
 * the "add items to an existing round" reconcile flow) has been landing in
 * kotPrints platform-wide with nothing to stop it. The enum only listed
 * 'auto-punch' and 'manual-reprint'. The FIRST time anything runs a normal
 * full-document `.save()` on that same order afterward — settle, cancel,
 * decrement, any of them — Mongoose validates the whole document, including
 * the already-stored 'reconcile' entry, and refuses the save. The settle
 * itself never touched kotPrints; it just inherited a landmine planted
 * earlier by an unrelated write path.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('Order.kotPrints.triggeredBy enum covers every value the app actually writes', () => {
  let mongoServer, Restaurant, Order;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('./Restaurant.js')).default;
    Order = (await import('./Order.js')).default;
    await Order.init();
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Order.deleteMany({})]);
  });

  test('an order that already carries a reconcile-triggered kotPrints entry can still be saved (settle, cancel, etc.)', async () => {
    const restaurant = await Restaurant.create({
      name: 'Paratha Point',
      slug: 'paratha-point-' + Date.now() + Math.random().toString(36).slice(2, 8),
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@test.com`, phone: '0', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
    });
    const order = await Order.create({
      restaurantId: restaurant._id,
      orderType: 'dine_in',
      tableType: 'dine_in',
      status: 'received',
      items: [{ name: 'Paratha', quantity: 1, price: 60 }],
      subtotal: 60,
      total: 60,
    });

    // Exactly how kot.service.js's printOrderKOT writes it: findByIdAndUpdate
    // with a bare $push, which does NOT run schema validators. This is the
    // real write path that let 'reconcile' land regardless of the enum.
    await Order.findByIdAndUpdate(order._id, {
      $push: {
        kotPrints: {
          sequence: 3,
          isReprint: false,
          triggeredBy: 'reconcile',
          itemSnapshot: [{ name: 'Paratha', quantity: 1 }],
          printedAt: new Date(),
        },
      },
    });

    // Now do what settle (and cancel, decrement, ...) actually do: load the
    // full document and .save() it, which DOES run full validation.
    const fresh = await Order.findById(order._id);
    fresh.status = 'served';
    await assert.doesNotReject(
      () => fresh.save(),
      'a document carrying a legitimately-written reconcile kotPrints entry must remain saveable'
    );
  });
});
