/**
 * The Paratha Point, ORD-0190, 2026-09-11: a customer voided two of three
 * items (a Paratha, and one of two identical Kulchas) via Flash POS, leaving
 * one active Kulcha. The reconcile flow's "print a KOT for what I just
 * added" call — reconcileOrderController: printOrderKOT(order, restaurant,
 * { triggeredBy: 'reconcile', onlyItems: result.addedItems.map(i => i._id) })
 * — printed a physical "Round 2" ticket listing all THREE items, including
 * the two already-voided ones. The kitchen had no way to tell from paper
 * that 2 of 3 were cancelled.
 *
 * Root cause: printOrderKOT never read `opts.onlyItems` at all — only
 * `opts.items` (a pre-built snapshot). With no `opts.items` supplied, it fell
 * through to snapshotting the WHOLE order, voided items included.
 * `onlyItems` was a silent no-op from the day it was added at the call site.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Order, Restaurant, printOrderKOT;

before(async () => {
  mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mem.getUri());
  Order = (await import('../models/Order.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
  await import('../models/PrintJob.js');
  ({ printOrderKOT } = await import('./kot.service.js'));
});

after(async () => {
  await mongoose.disconnect();
  await mem.stop();
});

beforeEach(async () => {
  for (const coll of Object.values(mongoose.connection.collections)) {
    await coll.deleteMany({});
  }
});

async function seed() {
  const restaurant = await Restaurant.create({
    name: 'Paratha Point',
    slug: 'pp-' + Date.now() + Math.random().toString(36).slice(2, 8),
    owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@test.com`, phone: '0', passwordHash: 'h' },
    plan: { tier: 'growth', isActive: true },
    settings: { printerType: 'agent', kot: { enabled: true } },
  });
  const order = await Order.create({
    restaurantId: restaurant._id,
    orderType: 'counter',
    tableType: 'counter',
    status: 'preparing',
    items: [
      { name: 'Aloo Pyaaza Paratha - APP', quantity: 1, price: 200, billAdjustment: { voided: true } },
      { name: 'Aloo Pyaaz Kulcha - APK', quantity: 1, price: 230, billAdjustment: { voided: true } },
      { name: 'Aloo Pyaaz Kulcha - APK', quantity: 1, price: 230, billAdjustment: { voided: false } },
    ],
    subtotal: 230,
    total: 230,
  });
  return { restaurant, order };
}

describe('printOrderKOT — onlyItems actually restricts the ticket', () => {
  it('prints only the named item, not the whole order (voided lines excluded)', async () => {
    const { restaurant, order } = await seed();
    const activeItem = order.items[2];

    const result = await printOrderKOT(order, restaurant, {
      triggeredBy: 'reconcile',
      onlyItems: [activeItem._id],
    });
    assert.equal(result.printed, true, JSON.stringify(result));

    const reloaded = await Order.findById(order._id).lean();
    const entry = reloaded.kotPrints.at(-1);
    assert.equal(entry.itemSnapshot.length, 1, `expected exactly 1 item on the ticket, got: ${JSON.stringify(entry.itemSnapshot)}`);
    assert.equal(entry.itemSnapshot[0].name, 'Aloo Pyaaz Kulcha - APK');
  });

  it('falls back to the whole order when onlyItems is not given (existing auto-punch behaviour, unchanged)', async () => {
    const { restaurant, order } = await seed();

    await printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' });

    const reloaded = await Order.findById(order._id).lean();
    const entry = reloaded.kotPrints.at(-1);
    assert.equal(entry.itemSnapshot.length, 3, 'no onlyItems given — the existing whole-order behaviour must be unchanged');
  });
});
