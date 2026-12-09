/**
 * settings.billPrint.skipForAppOrders — an order the customer placed in the app
 * prints its kitchen ticket but not a bill.
 *
 * La Tinns, 2026-11-11: every PWA order produced a KOT *and* a counter bill. The
 * customer already has the bill on their phone, so the second slip was paper
 * nobody collected.
 *
 * Same strategy as createManualOrder.payPrint.test.js: printerType 'agent' means
 * both printOrderReceipt and printOrderKOT queue real PrintJob docs, so the
 * assertions read the queue rather than mocking the printer.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('app orders: bill print is optional, KOT is not', () => {
  let mongoServer, app, Restaurant, Table, MenuItem, Order, PrintJob;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    PrintJob = (await import('../models/PrintJob.js')).default;

    const { createOrder } = await import('./order.controller.js');
    await Order.init();
    await PrintJob.init();

    app = express();
    app.use(express.json());
    app.post('/test/orders', (req, _res, next) => { req.app.set('io', null); next(); }, createOrder);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}), Table.deleteMany({}), MenuItem.deleteMany({}),
      Order.deleteMany({}), PrintJob.deleteMany({}),
    ]);
  });

  async function seed(skipForAppOrders) {
    const uniq = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    const restaurant = await Restaurant.create({
      name: 'App Print Cafe',
      slug: 'app-print-' + uniq,
      orderType: 'delivery',
      owner: { name: 'Owner', email: `o-${uniq}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      settings: {
        gstRatePercent: 5,
        timezone: 'Asia/Kolkata',
        printerType: 'agent',
        kot: { enabled: true },
        ...(skipForAppOrders === undefined ? {} : { billPrint: { skipForAppOrders } }),
      },
    });
    const menuItem = await MenuItem.create({
      restaurantId: restaurant._id, name: 'Chai', price: 30, isAvailable: true, category: 'Beverages',
    });
    // createOrder resolves the channel from the TABLE: a counter table makes the
    // order a self-order ('self_qr'), a normal table a scan-at-table one
    // ('qr_dinein'). Both are app intakes; the kiosk overrides it in the body.
    const counter = await Table.create({
      restaurantId: restaurant._id, tableNumber: 101, tableType: 'counter', capacity: 1, isActive: true,
      qrToken: 'c-' + uniq,
    });
    const dineIn = await Table.create({
      restaurantId: restaurant._id, tableNumber: 1, capacity: 4, isActive: true, qrToken: 'd-' + uniq,
    });
    return { restaurant, menuItem, counter, dineIn };
  }

  /** Place an order the way the customer app does, and wait for the deferred print. */
  async function placeOrder(seeded, body = {}) {
    const { restaurant, menuItem, counter } = seeded;
    const { default: supertest } = await import('supertest');
    const res = await supertest(app).post('/test/orders').send({
      restaurantId: restaurant._id.toString(),
      tableId: (body.tableId || counter._id).toString(),
      items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }],
      customerName: 'Guest',
      ...body,
      tableId: (body.tableId || counter._id).toString(),
    });
    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    // Printing is a deferred side-effect so the customer's order confirms fast.
    await new Promise((r) => setTimeout(r, 250));
    return res;
  }

  const jobsOf = async (restaurant, type) =>
    PrintJob.countDocuments({ restaurantId: restaurant._id, type });

  test('default: an app order still prints both, so no outlet changes by upgrading', async () => {
    const seeded = await seed(undefined);
    const { restaurant } = seeded;
    await placeOrder(seeded);

    assert.equal(await jobsOf(restaurant, 'kot'), 1, 'KOT printed');
    assert.equal(await jobsOf(restaurant, 'receipt'), 1, 'bill still printed — unchanged behaviour');
  });

  test('setting on: an app order prints the KOT and no bill', async () => {
    const seeded = await seed(true);
    const { restaurant } = seeded;
    await placeOrder(seeded);

    assert.equal(await jobsOf(restaurant, 'kot'), 1, 'the kitchen must still get its ticket');
    assert.equal(await jobsOf(restaurant, 'receipt'), 0, 'no counter bill for an app order');
  });

  test('setting explicitly off behaves like the default', async () => {
    const seeded = await seed(false);
    const { restaurant } = seeded;
    await placeOrder(seeded);

    assert.equal(await jobsOf(restaurant, 'kot'), 1);
    assert.equal(await jobsOf(restaurant, 'receipt'), 1);
  });

  test('a KIOSK order keeps its bill even with the setting on', async () => {
    // That customer is standing at the counter waiting for the slip — the whole
    // reason this is scoped to app intakes and not to "customer-placed".
    const seeded = await seed(true);
    const { restaurant } = seeded;
    await placeOrder(seeded, { intake: 'kiosk' });

    assert.equal(await jobsOf(restaurant, 'kot'), 1);
    assert.equal(await jobsOf(restaurant, 'receipt'), 1, 'kiosk is not an app order');
  });

  test('a dine-in scan order also drops its bill', async () => {
    const seeded = await seed(true);
    const { restaurant } = seeded;
    await placeOrder(seeded, { tableId: seeded.dineIn._id, intake: 'qr_dinein' });

    assert.equal(await jobsOf(restaurant, 'kot'), 1);
    assert.equal(await jobsOf(restaurant, 'receipt'), 0);
  });
});
