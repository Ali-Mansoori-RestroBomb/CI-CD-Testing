// Category and named-dish KOT routing never reached the printer (#30 follow-up).
//
// stationForItem() resolves a station by named dish (menuItemId) -> category ->
// stationName -> courseOrder. That resolver works fine on the KDS, which reads
// order.items directly. But snapshotFromOrderItems() in kot.service.js — the
// function that builds what actually gets PRINTED — only ever copied name,
// quantity, variantLabel, modifiers, specialInstructions and stationName onto
// the snapshot. category and menuItemId were dropped, so the printed path could
// only ever resolve by courseOrder (backfilled from a MenuItem re-query) or
// stationName. A station configured to claim a category or a named dish would
// see it on the KDS but never on paper.
//
// This test proves the printed ticket end to end: seed stations that claim by
// category and by named dish, punch an order whose lines carry those fields,
// call the real printOrderKOT, and assert the PrintJob documents landed on the
// right printerKey.

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, Order, MenuItem, PrintJob, printOrderKOT, rid, restaurant;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  Order = (await import('../models/Order.js')).default;
  MenuItem = (await import('../models/MenuItem.js')).default;
  PrintJob = (await import('../models/PrintJob.js')).default;
  ({ printOrderKOT } = await import('./kot.service.js'));
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

async function seedRestaurant(stations) {
  await Promise.all([Restaurant.deleteMany({}), Order.deleteMany({}), MenuItem.deleteMany({}), PrintJob.deleteMany({})]);
  const r = await Restaurant.create({
    name: 'KYC',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    flags: { kotStationRouting: true },
    settings: { printerType: 'agent', kot: { enabled: true }, kitchen: { stations } },
  });
  rid = r._id.toString();
  restaurant = await Restaurant.findById(rid).lean();
  return r;
}

const jobs = () => PrintJob.find({ type: 'kot' }).lean();
const textOf = (j) => Buffer.from(j.payloadBase64 ?? j.payload ?? '', 'base64')
  .toString('binary').replace(/\x1b[!aE][\s\S]/g, '').replace(/\x1d[BvV][\s\S]/g, '');

describe('a station that claims a whole category', () => {
  test('routing follows the LINE\'s own category, not a same-day recategorised MenuItem', async () => {
    // Discriminating on purpose: the MenuItem is (now) filed under 'Starters',
    // but this order line was punched back when the dish was 'Desserts' and its
    // snapshot carries that. If the category passthrough in
    // snapshotFromOrderItems were ever deleted, the line would have no category
    // of its own, the backfill would kick in, and it would pull the CURRENT
    // MenuItem category ('Starters') — routing to the wrong station. A test
    // that only asserts against a matching MenuItem category can't tell a real
    // passthrough from a lucky backfill; this one can.
    const DESSERTS_STATION = { name: 'Desserts', categories: ['Desserts'], printerKey: 'kot-dessert' };
    const STARTERS_STATION = { name: 'Starters', categories: ['Starters'], printerKey: 'kot-starter' };
    await seedRestaurant([DESSERTS_STATION, STARTERS_STATION]);

    const dessert = await MenuItem.create({
      restaurantId: rid, name: 'Gulab Jamun', price: 90, category: 'Starters', courseOrder: 4,
    });
    const order = await Order.create({
      restaurantId: rid, orderNumber: 'ORD-1', orderType: 'counter', status: 'received', total: 90,
      items: [
        { menuItemId: dessert._id, name: 'Gulab Jamun', quantity: 1, price: 90, category: 'Desserts', courseOrder: 4 },
      ],
    });

    const res = await printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' });
    assert.equal(res.printed, true);

    const all = await jobs();
    assert.deepEqual(all.map((j) => j.printerKey).sort(), ['kot-dessert'], 'the LINE\'s own category must win, not the MenuItem\'s current one');
    assert.match(textOf(all[0]), /Gulab Jamun/);
  });
});

describe('a station that claims an individual dish by name', () => {
  test('a line identified by menuItemId prints on the station printer, even outside its category/course', async () => {
    // Bar claims ONE specific dish (a smoothie hiding in a food category / course),
    // not the whole category — the most specific claim there is. The station's
    // menuItemIds needs the dish's _id, so seed with no stations first, create
    // the dish, then patch the station config in.
    await seedRestaurant([]);
    const drink = await MenuItem.create({
      restaurantId: rid, name: 'Mango Smoothie', price: 150, category: 'Beverages', courseOrder: 2,
    });
    await Restaurant.findByIdAndUpdate(rid, {
      'settings.kitchen.stations': [{ name: 'Bar', menuItemIds: [drink._id], printerKey: 'kot-bar' }],
    });
    restaurant = await Restaurant.findById(rid).lean();

    const order = await Order.create({
      restaurantId: rid, orderNumber: 'ORD-2', orderType: 'counter', status: 'received', total: 150,
      items: [
        { menuItemId: drink._id, name: 'Mango Smoothie', quantity: 1, price: 150, category: 'Beverages', courseOrder: 2 },
      ],
    });

    const res = await printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' });
    assert.equal(res.printed, true);

    const all = await jobs();
    assert.deepEqual(all.map((j) => j.printerKey).sort(), ['kot-bar'], 'the named-dish claim must route the line to its station printer');
    assert.match(textOf(all[0]), /Mango Smoothie/);
  });
});

describe('legacy orders that predate the category field', () => {
  test('a line with menuItemId but no category still routes by course, via the MenuItem backfill', async () => {
    const TANDOOR_STATION = { name: 'Tandoor', courseOrders: [1], printerKey: 'kot-tandoor' };
    await seedRestaurant([TANDOOR_STATION]);

    const starter = await MenuItem.create({
      restaurantId: rid, name: 'Paneer Tikka', price: 200, category: 'Starters', courseOrder: 1,
    });
    // Simulate an old order line punched before `category` was snapshotted onto
    // OrderItem: menuItemId is present, category is not.
    const order = await Order.create({
      restaurantId: rid, orderNumber: 'ORD-3', orderType: 'counter', status: 'received', total: 200,
      items: [
        { menuItemId: starter._id, name: 'Paneer Tikka', quantity: 1, price: 200 },
      ],
    });

    const res = await printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' });
    assert.equal(res.printed, true);

    const all = await jobs();
    assert.deepEqual(all.map((j) => j.printerKey).sort(), ['kot-tandoor'], 'the legacy backfill path must still resolve courseOrder from MenuItem');
    assert.match(textOf(all[0]), /Paneer Tikka/);
  });
});

describe('reprinting a KOT from its persisted snapshot', () => {
  test('a named-dish line still reaches its station printer, not the default, on reprint', async () => {
    // The Critical case: printOrderKOT persists Order.kotPrints[].itemSnapshot,
    // and a reprint replays THAT (opts.items), never order.items again. If the
    // itemSnapshot subschema doesn't carry menuItemId/category/courseOrder,
    // Mongoose strict casting silently strips them on save, so the persisted
    // snapshot forgets which dish each line was — a named-dish or category
    // claim would resolve correctly on the FIRST print, then silently fall
    // back to the default 'kot' printer on every reprint after.
    const BAR_STATION = { name: 'Bar', menuItemIds: [], printerKey: 'kot-bar' };
    await seedRestaurant([]);
    const drink = await MenuItem.create({
      restaurantId: rid, name: 'Mango Smoothie', price: 150, category: 'Beverages', courseOrder: 2,
    });
    await Restaurant.findByIdAndUpdate(rid, {
      'settings.kitchen.stations': [{ ...BAR_STATION, menuItemIds: [drink._id] }],
    });
    restaurant = await Restaurant.findById(rid).lean();

    const order = await Order.create({
      restaurantId: rid, orderNumber: 'ORD-4', orderType: 'counter', status: 'received', total: 150,
      items: [
        { menuItemId: drink._id, name: 'Mango Smoothie', quantity: 1, price: 150, category: 'Beverages', courseOrder: 2 },
      ],
    });

    // First print — auto-punch, snapshotted fresh from order.items.
    const first = await printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' });
    assert.equal(first.printed, true);
    const firstJobs = await jobs();
    assert.deepEqual(firstJobs.map((j) => j.printerKey).sort(), ['kot-bar'], 'sanity check: the first print routes correctly');

    // Read back exactly what got persisted — this is what a reprint replays.
    const fresh = await Order.findById(order._id).lean();
    assert.equal(fresh.kotPrints.length, 1);
    const persistedSnapshot = fresh.kotPrints[0].itemSnapshot;
    assert.equal(
      String(persistedSnapshot[0].menuItemId || ''),
      String(drink._id),
      'menuItemId must survive the round trip through Order.kotPrints[].itemSnapshot'
    );

    // Clear the print queue so the reprint's jobs are unambiguous.
    await PrintJob.deleteMany({});

    const reprint = await printOrderKOT(order, restaurant, {
      triggeredBy: 'manual-reprint',
      isReprint: true,
      sequence: 1,
      items: persistedSnapshot,
    });
    assert.equal(reprint.printed, true);

    const reprintJobs = await jobs();
    assert.deepEqual(
      reprintJobs.map((j) => j.printerKey).sort(),
      ['kot-bar'],
      'a reprint replayed from the persisted snapshot must still route to the station printer, not fall back to the default'
    );
    assert.match(textOf(reprintJobs[0]), /Mango Smoothie/);
  });
});

describe('reprinting a KOT whose persisted snapshot predates menuItemId on the subschema', () => {
  test('a snapshot line with no menuItemId still routes by position against order.items', async () => {
    // itemSnapshot documents persisted BEFORE menuItemId/category/courseOrder
    // were added to the subschema carry none of the three. The id-based join
    // (ids = routedItems.map(snap => snap.menuItemId).filter(Boolean)) is empty
    // for every line, so nothing gets backfilled and every line falls through
    // to the fallback printer — a reprint of anything predating this deploy
    // loses station routing entirely, even though `order.items` (the live
    // order, never touched by the old schema) still has every menuItemId.
    const TANDOOR_STATION = { name: 'Tandoor', courseOrders: [1], printerKey: 'kot-tandoor' };
    await seedRestaurant([TANDOOR_STATION]);

    const starter = await MenuItem.create({
      restaurantId: rid, name: 'Paneer Tikka', price: 200, category: 'Starters', courseOrder: 1,
    });
    const order = await Order.create({
      restaurantId: rid, orderNumber: 'ORD-5', orderType: 'counter', status: 'received', total: 200,
      items: [
        { menuItemId: starter._id, name: 'Paneer Tikka', quantity: 1, price: 200, category: 'Starters', courseOrder: 1 },
      ],
    });

    // A hand-built pre-migration snapshot: only what the OLD schema kept.
    const oldSnapshot = [{ name: 'Paneer Tikka', quantity: 1 }];

    const reprint = await printOrderKOT(order, restaurant, {
      triggeredBy: 'manual-reprint', isReprint: true, sequence: 1, items: oldSnapshot,
    });
    assert.equal(reprint.printed, true);

    const all = await jobs();
    assert.deepEqual(
      all.map((j) => j.printerKey).sort(),
      ['kot-tandoor'],
      'a reprint with no menuItemId on the snapshot must still resolve the station via order.items by position, not fall back to the default'
    );
    assert.match(textOf(all[0]), /Paneer Tikka/);
  });

  test('when the counts differ (a Flash POS round snapshot) positional fallback must NOT kick in', async () => {
    // routedItems is a SUBSET of order.items on a round reprint (only the
    // round's added lines were snapshotted). Falling back positionally here
    // would join the wrong line to the wrong menuItemId — worse than no join
    // at all — so the fix must gate on routedItems.length === order.items.length.
    const TANDOOR_STATION = { name: 'Tandoor', courseOrders: [1], printerKey: 'kot-tandoor' };
    const DESSERT_STATION = { name: 'Desserts', courseOrders: [4], printerKey: 'kot-dessert' };
    await seedRestaurant([TANDOOR_STATION, DESSERT_STATION]);

    const starter = await MenuItem.create({
      restaurantId: rid, name: 'Paneer Tikka', price: 200, category: 'Starters', courseOrder: 1,
    });
    const dessert = await MenuItem.create({
      restaurantId: rid, name: 'Gulab Jamun', price: 90, category: 'Desserts', courseOrder: 4,
    });
    const order = await Order.create({
      restaurantId: rid, orderNumber: 'ORD-6', orderType: 'counter', status: 'received', total: 290,
      items: [
        { menuItemId: starter._id, name: 'Paneer Tikka', quantity: 1, price: 200, category: 'Starters', courseOrder: 1 },
        { menuItemId: dessert._id, name: 'Gulab Jamun', quantity: 1, price: 90, category: 'Desserts', courseOrder: 4 },
      ],
    });

    // Only the SECOND line (Gulab Jamun) was in this round's snapshot, with no
    // menuItemId — index 0 here does NOT correspond to order.items[0].
    const roundSnapshot = [{ name: 'Gulab Jamun', quantity: 1 }];

    const reprint = await printOrderKOT(order, restaurant, {
      triggeredBy: 'manual-reprint', isReprint: true, sequence: 1, items: roundSnapshot,
    });
    assert.equal(reprint.printed, true);

    const all = await jobs();
    assert.notDeepEqual(
      all.map((j) => j.printerKey).sort(),
      ['kot-tandoor'],
      'positional fallback must not fire when the snapshot is a subset of order.items — that would route Gulab Jamun to Tandoor'
    );
  });
});
