import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, Ingredient, StockLog, DailyStock, ledger, ctrl;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'reportsControllerTest' });
  Restaurant = (await import('../../models/Restaurant.js')).default;
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  DailyStock = (await import('../../models/v2/DailyStock.js')).default;
  ledger = await import('../../services/v2/stockLedger.service.js');
  ctrl = await import('./reports.controller.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Restaurant.deleteMany({});
  await Ingredient.deleteMany({});
  await StockLog.deleteMany({});
  await DailyStock.deleteMany({});
});

function mockRes() {
  return {
    body: null,
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

function mockReq(restaurantId, query = {}, user) {
  return {
    params: { restaurantId: String(restaurantId) },
    query,
    user: user || { restaurantId: String(restaurantId) },
  };
}

async function makeRestaurant({ timezone = 'Asia/Kolkata', businessDayStart } = {}) {
  const settings = { timezone };
  if (businessDayStart !== undefined) settings.businessDayStart = businessDayStart;
  return Restaurant.create({
    name: 'Reports Diner',
    owner: {
      name: 'O',
      email: `owner-${Math.random()}@test.com`,
      phone: '+910000000000',
      passwordHash: 'x',
    },
    settings,
  });
}

describe('stockReport (controller)', () => {
  it('(k) a business day starting at 04:00 assigns a 01:30 local sale to the previous calendar day', async () => {
    const restaurant = await makeRestaurant({ timezone: 'Asia/Kolkata', businessDayStart: '04:00' });
    const rid = restaurant._id;
    const ing = await Ingredient.create({ restaurantId: rid, name: 'Rice', unit: 'kg', cost: 40 });
    await ledger.applyStockChange(rid, [{ ingredientId: ing._id, delta: 10, unitCost: 40 }], { type: 'purchase' });
    await StockLog.collection.updateOne(
      { ingredientId: ing._id, type: 'purchase' },
      { $set: { createdAt: new Date('2026-08-25T00:00:00Z') } },
    );
    // 2026-09-02T01:30+05:30 local == 2026-09-01T20:00:00Z
    await ledger.applyStockChange(rid, [{ ingredientId: ing._id, delta: -1, unitCost: 40 }], { type: 'consumption', referenceType: 'order' });
    await StockLog.collection.updateOne(
      { ingredientId: ing._id, type: 'consumption' },
      { $set: { createdAt: new Date('2026-09-01T20:00:00Z') } },
    );

    const res1 = mockRes();
    await ctrl.stockReport(mockReq(rid, { from: '2026-09-01', to: '2026-09-01' }), res1, (e) => { throw e; });
    const row1 = res1.body.rows.find((r) => r.name === 'Rice');
    assert.equal(row1.sold, 1, 'the 01:30 sale belongs to the business day it falls before the 04:00 cutover');

    const res2 = mockRes();
    await ctrl.stockReport(mockReq(rid, { from: '2026-09-02', to: '2026-09-02' }), res2, (e) => { throw e; });
    const row2 = res2.body.rows.find((r) => r.name === 'Rice');
    assert.equal(row2?.sold ?? 0, 0, 'the same sale must not also appear on the calendar-next-day report');
  });

  it('(m) 400 with { error } for bad date input, and 403 for another outlet', async () => {
    const restaurant = await makeRestaurant();
    const rid = restaurant._id;

    const res1 = mockRes();
    await ctrl.stockReport(mockReq(rid, { from: '', to: '2026-09-01' }), res1, (e) => { throw e; });
    assert.equal(res1.statusCode, 400);
    assert.ok(res1.body.error);

    const res2 = mockRes();
    await ctrl.stockReport(mockReq(rid, { from: '2026-09-05', to: '2026-09-01' }), res2, (e) => { throw e; });
    assert.equal(res2.statusCode, 400);
    assert.ok(res2.body.error);

    const res3 = mockRes();
    await ctrl.stockReport(mockReq(rid, { from: '2026-01-01', to: '2027-01-02' }), res3, (e) => { throw e; });
    assert.equal(res3.statusCode, 400);
    assert.ok(res3.body.error);

    // Fix round 1, minor #2: an impossible calendar date (2026 is not a leap
    // year — Feb has 29 days) must not silently roll forward into March.
    const res3b = mockRes();
    await ctrl.stockReport(mockReq(rid, { from: '2026-02-30', to: '2026-02-30' }), res3b, (e) => { throw e; });
    assert.equal(res3b.statusCode, 400);
    assert.ok(res3b.body.error);

    const otherRid = new mongoose.Types.ObjectId();
    const res4 = mockRes();
    let forwarded;
    await ctrl.stockReport(
      mockReq(otherRid, { from: '2026-09-01', to: '2026-09-01' }, { restaurantId: String(rid) }),
      res4,
      (err) => { forwarded = err; },
    );
    assert.equal(forwarded?.status, 403);
  });

  // Fix round 2, M2: an out-of-range month or day makes Date.parse return NaN
  // rather than rolling forward — new Date(NaN).toISOString() then threw an
  // uncaught RangeError (no .status), which handleReportError forwarded to
  // next as a 500 instead of the 400 every other bad date gets. Proven at the
  // controller level, through ctrl.stockReport, so the actual res.statusCode
  // is what's asserted — not just that the helper throws.
  it('(m2) an out-of-range month/day is a 400, never an uncaught 500', async () => {
    const restaurant = await makeRestaurant();
    const rid = restaurant._id;

    for (const badDate of ['2026-13-01', '2026-01-32', '2026-00-10', '2026-02-30']) {
      const res = mockRes();
      await ctrl.stockReport(mockReq(rid, { from: badDate, to: badDate }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 400, `${badDate} should be a 400, not an uncaught error`);
      assert.equal(res.body.error, 'Pick a start and an end date', `${badDate} should carry the expected message`);
    }
  });
});

describe('varianceReport (controller)', () => {
  it('400 with { error } for a bad range, and 403 for another outlet', async () => {
    const restaurant = await makeRestaurant();
    const rid = restaurant._id;

    const res1 = mockRes();
    await ctrl.varianceReport(mockReq(rid, { from: '2026-09-05', to: '2026-09-01' }), res1, (e) => { throw e; });
    assert.equal(res1.statusCode, 400);
    assert.ok(res1.body.error);

    const otherRid = new mongoose.Types.ObjectId();
    const res2 = mockRes();
    let forwarded;
    await ctrl.varianceReport(
      mockReq(otherRid, { from: '2026-09-01', to: '2026-09-01' }, { restaurantId: String(rid) }),
      res2,
      (err) => { forwarded = err; },
    );
    assert.equal(forwarded?.status, 403);
  });

  it('the response carries registers, the count of submitted registers in range', async () => {
    const restaurant = await makeRestaurant();
    const rid = restaurant._id;
    const ing = await Ingredient.create({ restaurantId: rid, name: 'Rice', unit: 'kg', cost: 40 });

    await DailyStock.create({
      restaurantId: rid,
      date: new Date('2026-09-01T00:00:00Z'),
      status: 'submitted',
      entries: [
        { ingredientId: ing._id, opening: 10, purchases: 0, theoretical: 2, counted: 8, band: 'green' },
      ],
    });
    await DailyStock.create({
      restaurantId: rid,
      date: new Date('2026-09-02T00:00:00Z'),
      status: 'draft',
      entries: [
        { ingredientId: ing._id, opening: 8, purchases: 0, theoretical: 2, counted: 6, band: 'green' },
      ],
    });

    const res = mockRes();
    await ctrl.varianceReport(mockReq(rid, { from: '2026-09-01', to: '2026-09-02' }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.registers, 1);
    assert.equal(res.body.from, '2026-09-01');
    assert.equal(res.body.to, '2026-09-02');
    assert.equal(typeof res.body.timezone, 'string');
    assert.ok(res.body.timezone.length > 0);
    const row = res.body.rows.find((r) => r.name === 'Rice');
    assert.equal(row.days, 1);
  });
});

describe('wasteReport (controller)', () => {
  it('400 with { error } for a bad range, and 403 for another outlet', async () => {
    const restaurant = await makeRestaurant();
    const rid = restaurant._id;

    const res1 = mockRes();
    await ctrl.wasteReport(mockReq(rid, { from: '2026-09-05', to: '2026-09-01' }), res1, (e) => { throw e; });
    assert.equal(res1.statusCode, 400);
    assert.ok(res1.body.error);

    const otherRid = new mongoose.Types.ObjectId();
    const res2 = mockRes();
    let forwarded;
    await ctrl.wasteReport(
      mockReq(otherRid, { from: '2026-09-01', to: '2026-09-01' }, { restaurantId: String(rid) }),
      res2,
      (err) => { forwarded = err; },
    );
    assert.equal(forwarded?.status, 403);
  });

  it('the response carries from/to/timezone and the waste grouped by reason', async () => {
    const restaurant = await makeRestaurant();
    const rid = restaurant._id;
    const ing = await Ingredient.create({ restaurantId: rid, name: 'Milk', unit: 'kg', cost: 60 });

    await ledger.applyStockChange(rid, [{ ingredientId: ing._id, delta: 10, unitCost: 60 }], { type: 'purchase' });
    await StockLog.collection.updateOne(
      { ingredientId: ing._id, type: 'purchase' },
      { $set: { createdAt: new Date('2026-08-25T00:00:00Z') } },
    );
    await ledger.applyStockChange(
      rid,
      [{ ingredientId: ing._id, delta: -1, unitCost: 60 }],
      { type: 'waste', reason: 'spoilage' },
    );
    await StockLog.collection.updateOne(
      { ingredientId: ing._id, type: 'waste' },
      { $set: { createdAt: new Date('2026-09-01T06:00:00Z') } },
    );

    const res = mockRes();
    await ctrl.wasteReport(mockReq(rid, { from: '2026-09-01', to: '2026-09-01' }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.from, '2026-09-01');
    assert.equal(res.body.to, '2026-09-01');
    assert.ok(res.body.timezone);
    assert.deepEqual(res.body.byReason, [{ reason: 'spoilage', entries: 1, value: 60 }]);
    assert.equal(res.body.totals.value, 60);
    assert.equal(res.body.totals.entries, 1);
  });
});
