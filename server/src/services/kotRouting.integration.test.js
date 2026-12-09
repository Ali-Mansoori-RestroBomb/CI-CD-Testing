// Category-wise KOT routing end to end (#30).
//
// The splitter is unit-tested in utils/kotRouting.test.js. What matters here is
// that printOrderKOT actually queues ONE JOB PER PRINTER with the right lines —
// a correct splitter wired to the wrong printerKey would still send every ticket
// to the same machine, which is the bug this feature exists to remove.

import { test, describe, before, after, beforeEach } from 'node:test';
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

/**
 * Build a restaurant, two menu items in different categories, and an order of both.
 * Routing is per-store opt-in, so a seed that wants it must ask for it — same as prod.
 */
async function seed(stations, { routing = true, kitchenMode } = {}) {
  await Promise.all([Restaurant.deleteMany({}), Order.deleteMany({}), MenuItem.deleteMany({}), PrintJob.deleteMany({})]);
  const kitchen = stations ? { stations } : {};
  if (kitchenMode) kitchen.mode = kitchenMode;
  const r = await Restaurant.create({
    name: 'KYC',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    flags: { kotStationRouting: routing },
    settings: { printerType: 'agent', kot: { enabled: true }, kitchen },
  });
  rid = r._id.toString();
  restaurant = await Restaurant.findById(rid).lean();

  // courseOrder is what maps an item to a station (1 = starters, 4 = desserts).
  const starter = await MenuItem.create({ restaurantId: rid, name: 'Paneer Tikka', price: 200, category: 'Starters', courseOrder: 1 });
  const dessert = await MenuItem.create({ restaurantId: rid, name: 'Gulab Jamun', price: 90, category: 'Desserts', courseOrder: 4 });

  const order = await Order.create({
    restaurantId: rid, orderNumber: 'ORD-1', orderType: 'counter', status: 'received', total: 290,
    items: [
      { menuItemId: starter._id, name: 'Paneer Tikka', quantity: 1, price: 200 },
      { menuItemId: dessert._id, name: 'Gulab Jamun', quantity: 2, price: 45 },
    ],
  });
  return order;
}

const jobs = () => PrintJob.find({ type: 'kot' }).lean();
/** Printable text of a queued job. PrintJob stores the ESC/POS bytes base64-encoded. */
const textOf = (j) => Buffer.from(j.payloadBase64 ?? j.payload ?? '', 'base64')
  .toString('binary').replace(/\x1b[!aE][\s\S]/g, '').replace(/\x1d[BvV][\s\S]/g, '');

const TANDOOR = { name: 'Tandoor', courseOrders: [1], chefCount: 2, printerKey: 'kot-tandoor' };
const DESSERTS = { name: 'Desserts', courseOrders: [4], chefCount: 1, printerKey: 'kot-dessert' };

describe('with no routing configured', () => {
  test('queues exactly ONE job on the default printer', async () => {
    const order = await seed([{ name: 'Tandoor', courseOrders: [1], chefCount: 2 }]);
    const res = await printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' });
    assert.equal(res.printed, true);

    const all = await jobs();
    assert.equal(all.length, 1, 'unrouted stores must be completely unaffected');
    assert.equal(all[0].printerKey, 'kot');
  });
});

describe('with routing NOT enabled for the store', () => {
  // The gate that keeps every existing kitchen on the ticket it already prints.
  // Stations mapped to printers must be inert until the store opts in.
  test('queues ONE default ticket even when stations carry printerKeys', async () => {
    const order = await seed([TANDOOR, DESSERTS], { routing: false });
    const res = await printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' });
    assert.equal(res.printed, true);

    const all = await jobs();
    assert.equal(all.length, 1, 'a store without the flag must not have its slips split');
    assert.equal(all[0].printerKey, 'kot');
  });

  test('that one ticket carries every line', async () => {
    const order = await seed([TANDOOR, DESSERTS], { routing: false });
    await printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' });
    const [only] = await jobs();
    assert.match(textOf(only), /Paneer Tikka/);
    assert.match(textOf(only), /Gulab Jamun/, 'no dish may go missing from the kitchen ticket');
  });
});

describe('with stations mapped to printers', () => {
  test('queues one job PER printer', async () => {
    const order = await seed([TANDOOR, DESSERTS]);
    const res = await printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' });
    assert.equal(res.printed, true);

    const all = await jobs();
    assert.deepEqual(all.map((j) => j.printerKey).sort(), ['kot-dessert', 'kot-tandoor']);
  });

  test('each ticket carries only its own lines', async () => {
    const order = await seed([TANDOOR, DESSERTS]);
    await printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' });
    const all = await jobs();

    const starters = all.find((j) => j.printerKey === 'kot-tandoor');
    const dessert = all.find((j) => j.printerKey === 'kot-dessert');
    assert.match(textOf(starters), /Paneer Tikka/);
    assert.doesNotMatch(textOf(starters), /Gulab Jamun/, 'tandoor ticket must not carry the dessert');
    assert.match(textOf(dessert), /Gulab Jamun/);
    assert.doesNotMatch(textOf(dessert), /Paneer Tikka/);
  });

  test('an item whose station has no printer still reaches the default', async () => {
    const order = await seed([TANDOOR]);
    await printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' });
    const all = await jobs();

    const keys = all.map((j) => j.printerKey).sort();
    assert.deepEqual(keys, ['kot', 'kot-tandoor']);
    assert.match(textOf(all.find((j) => j.printerKey === 'kot')), /Gulab Jamun/);
  });

  test('routes exactly the same with no kitchen display at all', async () => {
    // A kot_only outlet runs on printed tickets and has no KDS — the common case
    // for a counter kitchen with a printer at each station. Stations exist there
    // purely as the routing vocabulary, so nothing about the split may depend on
    // a board being on. `kitchen.mode` is read by kitchenDisplayEnabled() in the
    // client and by the KDS bootstrap, and by nothing in the print path; this
    // pins that, because a stray gate here would silently un-route every station
    // in every printed-ticket kitchen.
    const order = await seed([TANDOOR, DESSERTS], { kitchenMode: 'kot_only' });
    const res = await printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' });
    assert.equal(res.printed, true);

    const all = await jobs();
    assert.deepEqual(all.map((j) => j.printerKey).sort(), ['kot-dessert', 'kot-tandoor']);
    assert.match(textOf(all.find((j) => j.printerKey === 'kot-tandoor')), /Paneer Tikka/);
    assert.match(textOf(all.find((j) => j.printerKey === 'kot-dessert')), /Gulab Jamun/);
  });

  test('still records ONE audit entry, not one per printer', async () => {
    // kotPrints is the reprint trail for the ORDER; three physical slips are still
    // one logical KOT, and counting them separately would break sequence numbers.
    const order = await seed([TANDOOR, DESSERTS]);
    await printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' });
    const fresh = await Order.findById(order._id).lean();
    assert.equal(fresh.kotPrints.length, 1);
    assert.equal(fresh.kotPrints[0].sequence, 1);
  });
});
