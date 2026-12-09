import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('testPrint — legacy gate removal', () => {
  let mongoServer, Restaurant, PrintJob, testPrint;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    PrintJob = (await import('../models/PrintJob.js')).default;
    ({ testPrint } = await import('./restaurant.controller.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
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
      slug: 'test-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      orderType: 'dine_in',
      owner: { name: 'Owner', email: `o${Date.now()}@x.com`, phone: '9999999999', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      settings: { printerType },
    });
  }

  test('agent mode → 200 and PrintJob created with printerKey=bill', async () => {
    const r = await makeRestaurant('agent');

    const req = {
      user: { restaurantId: r._id.toString() },
      query: {},
    };
    const res = mockRes();
    await testPrint(req, res, (err) => { throw err; });

    assert.equal(res.statusCode, 200);
    assert.ok(res._json?.success);

    const jobs = await PrintJob.find({ restaurantId: r._id });
    assert.equal(jobs.length, 1, 'one PrintJob should be created');
    assert.equal(jobs[0].printerKey, 'bill');
    assert.equal(jobs[0].type, 'receipt');
  });

  test('agent mode + ?type=kot → 200 and PrintJob created with printerKey=kot', async () => {
    const r = await makeRestaurant('agent');

    const req = {
      user: { restaurantId: r._id.toString() },
      query: { type: 'kot' },
    };
    const res = mockRes();
    await testPrint(req, res, (err) => { throw err; });

    assert.equal(res.statusCode, 200);
    assert.ok(res._json?.success);

    const jobs = await PrintJob.find({ restaurantId: r._id });
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].printerKey, 'kot');
    assert.equal(jobs[0].type, 'kot');
  });

  test('none mode → 400', async () => {
    const r = await makeRestaurant('none');

    const req = {
      user: { restaurantId: r._id.toString() },
      query: {},
    };
    const res = mockRes();
    await testPrint(req, res, (err) => { throw err; });

    assert.equal(res.statusCode, 400);
    assert.ok(res._json?.error?.includes('disabled'), `expected "disabled" in error, got: ${res._json?.error}`);
  });
});
