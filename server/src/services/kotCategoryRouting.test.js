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
  test('a line carrying that category prints on the station printer, not the default', async () => {
    const DESSERTS_STATION = { name: 'Desserts', categories: ['Desserts'], printerKey: 'kot-dessert' };
    await seedRestaurant([DESSERTS_STATION]);

    const dessert = await MenuItem.create({
      restaurantId: rid, name: 'Gulab Jamun', price: 90, category: 'Desserts', courseOrder: 4,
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
    assert.deepEqual(all.map((j) => j.printerKey).sort(), ['kot-dessert'], 'the category claim must route the line to its station printer');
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
