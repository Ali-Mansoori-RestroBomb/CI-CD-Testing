/**
 * The end the operator sees: a bill from AC Hall 1 prints on AC Hall 1's printer,
 * its leftovers print there too, and the food still prints where it is cooked.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, PrintJob, Table, MenuItem, TableSession, printOrderReceipt, printOrderKOT, createOrder;

const AREAS = [
  { name: 'AC Hall 1', billPrinterKey: 'area-ac-hall-1', kotFallbackKey: 'area-ac-hall-1' },
  { name: 'Main counter' },
];
const STATIONS = [
  { name: 'Kitchen', courseOrders: [2, 3], chefCount: 2, printerKey: 'kot-kitchen' },
];

// Shared across both describes below — one in-memory Mongo for the whole file.
before(async () => {
  process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  PrintJob = (await import('../models/PrintJob.js')).default;
  Table = (await import('../models/Table.js')).default;
  MenuItem = (await import('../models/MenuItem.js')).default;
  TableSession = (await import('../models/TableSession.js')).default;
  ({ printOrderReceipt } = await import('./printer.service.js'));
  ({ printOrderKOT } = await import('./kot.service.js'));
  ({ createOrder } = await import('../controllers/order.controller.js'));
});

after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

describe('area printing, end to end', () => {
  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}), PrintJob.deleteMany({}),
      Table.deleteMany({}), MenuItem.deleteMany({}), TableSession.deleteMany({}),
    ]);
  });

  const seed = (flagOn) => Restaurant.create({
    name: 'Kathiyawadi',
    owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '9999999999', passwordHash: 'h' },
    flags: { areaPrinterRouting: flagOn, kotStationRouting: true },
    settings: { printerType: 'agent', serviceAreas: AREAS, kitchen: { stations: STATIONS } },
  });

  const order = (serviceArea) => ({
    _id: new mongoose.Types.ObjectId(),
    orderNumber: 'ORD-0001',
    serviceArea,
    orderType: 'dine_in',
    tableNumber: 7,
    total: 500,
    items: [
      { name: 'Sev Tameta', quantity: 1, price: 180, courseOrder: 2 },
      { name: 'Bisleri', quantity: 1, price: 20, courseOrder: 5 },
    ],
  });

  const keysOf = async (type) =>
    (await PrintJob.find(type ? { type } : {}).lean()).map((j) => j.printerKey).sort();

  test('the bill goes to the ordering area\'s printer', async () => {
    const r = await seed(true);
    await printOrderReceipt(order('AC Hall 1'), r.toObject());
    assert.deepEqual(await keysOf('receipt'), ['area-ac-hall-1']);
  });

  test('an area with no bill printer still bills on the global printer', async () => {
    const r = await seed(true);
    await printOrderReceipt(order('Main counter'), r.toObject());
    assert.deepEqual(await keysOf('receipt'), ['bill']);
  });

  test('with the flag off the bill goes to the global printer', async () => {
    const r = await seed(false);
    await printOrderReceipt(order('AC Hall 1'), r.toObject());
    assert.deepEqual(await keysOf('receipt'), ['bill']);
  });

  test('cooked food prints at its station, leftovers at the area', async () => {
    const r = await seed(true);
    await printOrderKOT(order('AC Hall 1'), r.toObject(), { triggeredBy: 'auto-punch' });
    assert.deepEqual(await keysOf('kot'), ['area-ac-hall-1', 'kot-kitchen']);
  });

  test('with the flag off the leftovers go to the main kitchen ticket', async () => {
    const r = await seed(false);
    await printOrderKOT(order('AC Hall 1'), r.toObject(), { triggeredBy: 'auto-punch' });
    assert.deepEqual(await keysOf('kot'), ['kot', 'kot-kitchen']);
  });

  test('an order with no area behaves exactly as today', async () => {
    const r = await seed(true);
    await printOrderReceipt(order(undefined), r.toObject());
    await printOrderKOT(order(undefined), r.toObject(), { triggeredBy: 'auto-punch' });
    assert.deepEqual(await keysOf('receipt'), ['bill']);
    assert.deepEqual(await keysOf('kot'), ['kot', 'kot-kitchen']);
  });
});

/**
 * The two tests above call printOrderReceipt/printOrderKOT directly with a
 * hand-built restaurant object — which always carries `flags`. That proves
 * areaPrintersFor works, but not that the real punch actually feeds it a
 * restaurant WITH flags on it. createOrder (the customer-PWA punch) projects
 * its own restaurant separately and hands that object to the same deferred
 * print calls, so this drives the real controller end to end.
 */
describe('area printing via the real customer-PWA punch', () => {
  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}), PrintJob.deleteMany({}),
      Table.deleteMany({}), MenuItem.deleteMany({}), TableSession.deleteMany({}),
    ]);
  });

  function mockReq({ restaurantId, body }) {
    const rid = String(restaurantId);
    return {
      body,
      user: null,
      app: { get: () => null, set: () => {} },
      headers: {},
      get() { return undefined; },
      socket: { remoteAddress: '127.0.0.1' },
      ip: '127.0.0.1',
      __rid: rid,
    };
  }

  function mockRes() {
    return {
      statusCode: 200,
      body: null,
      status(code) { this.statusCode = code; return this; },
      json(data) { this.body = data; return this; },
      setHeader() {},
      getHeader() {},
    };
  }

  async function drive(controller, req, res) {
    let nextErr = null;
    await controller(req, res, (err) => { nextErr = err || new Error('next() with no error'); });
    if (nextErr) throw nextErr;
    return res;
  }

  const keysOf = async (type) =>
    (await PrintJob.find(type ? { type } : {}).lean()).map((j) => j.printerKey).sort();

  test('a dine-in PWA order from a table in a configured area queues its bill on the area printer', async () => {
    const r = await Restaurant.create({
      name: 'Kathiyawadi',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '9999999999', passwordHash: 'h' },
      flags: { areaPrinterRouting: true, kotStationRouting: true },
      settings: { printerType: 'agent', serviceAreas: AREAS, kitchen: { stations: STATIONS } },
    });
    const table = await Table.create({
      restaurantId: r._id, tableNumber: 7, label: 'T7', tableType: 'dine_in',
      floorOrWing: 'AC Hall 1', isActive: true, qrToken: `k-${Date.now()}`,
    });
    const dish = await MenuItem.create({
      restaurantId: r._id, name: 'Sev Tameta', price: 180, isAvailable: true,
      category: 'Kathiyawadi', courseOrder: 2,
    });

    const req = mockReq({
      restaurantId: r._id,
      body: {
        restaurantId: r._id.toString(),
        tableToken: table.qrToken,
        orderType: 'dine_in',
        items: [{ menuItemId: dish._id.toString(), quantity: 1 }],
      },
    });
    const res = await drive(createOrder, req, mockRes());
    assert.equal(res.statusCode, 201, `punch failed: ${JSON.stringify(res.body)}`);
    await res.punchSideEffects;

    // This is the real bug: a hand-built restaurant object in the two tests
    // above always has `flags`. The real punch path projects its own
    // restaurant with `.select(...)` and must ALSO carry `flags`, or the bill
    // silently falls back to the global 'bill' key instead of the area's.
    assert.deepEqual(await keysOf('receipt'), ['area-ac-hall-1']);
  });
});
