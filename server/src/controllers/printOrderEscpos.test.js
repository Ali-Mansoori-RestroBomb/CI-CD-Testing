import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('printOrderEscpos — legacy gate removal', () => {
  let mongoServer, Restaurant, Order, PrintJob, printOrderEscpos;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    PrintJob = (await import('../models/PrintJob.js')).default;
    ({ printOrderEscpos } = await import('./order.controller.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
    await Order.deleteMany({});
    await PrintJob.deleteMany({});
  });

  function mockRes() {
    return {
      statusCode: 200,
      _json: null,
      status(code) { this.statusCode = code; return this; },
      json(payload) { this._json = payload; return this; },
    };
  }

  async function makeRestaurant(printerType) {
    return Restaurant.create({
      name: 'Test Restaurant',
      slug: 'test-rest-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      orderType: 'dine_in',
      owner: { name: 'Owner', email: `o${Date.now()}@x.com`, phone: '9999999999', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      settings: { printerType },
    });
  }

  async function makeOrder(restaurantId) {
    return Order.create({
      restaurantId,
      orderNumber: 'ORD-0001',
      items: [{ name: 'Biryani', quantity: 1, price: 200, menuItemId: new mongoose.Types.ObjectId() }],
      status: 'received',
      source: 'direct',
      orderType: 'dine_in',
      grandTotal: 200,
    });
  }

  test('agent mode + type bill → 200 and PrintJob created with printerKey=bill', async () => {
    const r = await makeRestaurant('agent');
    const o = await makeOrder(r._id);

    const req = {
      params: { restaurantId: r._id.toString() },
      user: { restaurantId: r._id.toString() },
      body: { orderId: o._id.toString(), type: 'bill' },
    };
    const res = mockRes();
    await printOrderEscpos(req, res, (err) => { throw err; });

    assert.equal(res.statusCode, 200);
    assert.ok(res._json?.ok, 'response should have ok: true');

    const jobs = await PrintJob.find({ restaurantId: r._id });
    assert.equal(jobs.length, 1, 'one PrintJob should be created');
    assert.equal(jobs[0].printerKey, 'bill');
    assert.equal(jobs[0].type, 'receipt');
  });

  test('bluetooth mode + type order → 200 and PrintJob created', async () => {
    const r = await makeRestaurant('bluetooth');
    const o = await makeOrder(r._id);

    const req = {
      params: { restaurantId: r._id.toString() },
      user: { restaurantId: r._id.toString() },
      body: { orderId: o._id.toString(), type: 'order' },
    };
    const res = mockRes();
    await printOrderEscpos(req, res, (err) => { throw err; });

    assert.equal(res.statusCode, 200);
    assert.ok(res._json?.ok);

    const jobs = await PrintJob.find({ restaurantId: r._id });
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].printerKey, 'bill');
  });

  test('none mode → 400', async () => {
    const r = await makeRestaurant('none');
    const o = await makeOrder(r._id);

    const req = {
      params: { restaurantId: r._id.toString() },
      user: { restaurantId: r._id.toString() },
      body: { orderId: o._id.toString(), type: 'bill' },
    };
    const res = mockRes();
    await printOrderEscpos(req, res, (err) => { throw err; });

    assert.equal(res.statusCode, 400);
    assert.ok(res._json?.error?.includes('disabled'), `expected "disabled" in error, got: ${res._json?.error}`);
  });
});
