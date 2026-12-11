/**
 * todayReport.cutover.test.js
 *
 * Proves that getTodaySummary honours settings.businessDayStart when querying orders.
 *
 * Strategy: seed a real Restaurant in MongoMemoryServer, then stub Order.aggregate +
 * TableSession.find so we can inspect the `createdAt` window passed in $match — which
 * is the authoritative proof that the cutover offset was applied. No real orders needed.
 *
 * Restaurant: timezone='Asia/Kolkata' (UTC+5:30), businessDayStart='05:00'
 * Report date: '2026-06-18'
 *
 * With 05:00 cutover, the business day for 2026-06-18 runs:
 *   start  = 2026-06-18T05:00 IST = 2026-06-17T23:30:00Z
 *   end    = 2026-06-19T05:00 IST = 2026-06-18T23:30:00Z
 *
 * With 00:00 (calendar), the window is:
 *   start  = 2026-06-18T00:00 IST = 2026-06-17T18:30:00Z
 *   end    = 2026-06-19T00:00 IST = 2026-06-18T18:30:00Z
 *
 * Test A: businessDayStart='05:00'
 *   - An order at 2026-06-19T01:00 IST = 2026-06-18T19:30:00Z  → inside 05:00 window, EXCLUDED
 *     Wait — let's be precise:
 *     01:00 IST on 2026-06-19 = 2026-06-18T19:30:00Z
 *     The 05:00-cutover window for 2026-06-18 ends at 2026-06-18T23:30:00Z
 *     So 2026-06-18T19:30:00Z < 2026-06-18T23:30:00Z → INSIDE the window (should count)
 *
 *   Actually wait: 01:00 IST on 2026-06-19 (calendar next day) is STILL within the business
 *   day ending at 05:00 IST on 2026-06-19, but our window for business date 2026-06-18 ends
 *   at 2026-06-19T05:00 IST = 2026-06-18T23:30:00Z.
 *   01:00 IST on 2026-06-19 = 19:30Z on 2026-06-18 < 23:30Z → INCLUDED (correct).
 *
 *   - An order at 2026-06-19T06:00 IST = 2026-06-19T00:30:00Z  → after end (23:30Z), EXCLUDED.
 *
 * Test B: businessDayStart='00:00' (or unset)
 *   - Window for 2026-06-18: 18:30Z → 18:30Z+24h = 2026-06-18T18:30:00Z → 2026-06-19T18:30:00Z
 *     Wait: 2026-06-18T00:00 IST = 2026-06-17T18:30Z → 2026-06-18T18:30Z
 *   - Order at 01:00 IST on 2026-06-19 = 2026-06-18T19:30Z → after 18:30Z end → EXCLUDED.
 *   - Order at 23:00 IST on 2026-06-18 = 2026-06-18T17:30Z → before 18:30Z end → INCLUDED.
 *
 * We inspect the $match.createdAt window captured from Order.aggregate rather than seeding
 * real orders, which keeps the test fast and focused on the offset logic.
 */

import { describe, it, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

const RID = '507f1f77bcf86cd799439011';

let mongoServer;
let getTodaySummary;
let Restaurant, Order, TableSession;

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
  };
}

function mockReq({ rid = RID, query = {}, role = 'owner' } = {}) {
  return {
    params: { restaurantId: rid },
    query,
    user: { role, restaurantId: rid, id: 'u1' },
  };
}

function emptyAggResult() {
  return [{ totals: [], pipeline: [], byChannel: [], byPayment: [], hourly: [], byTimeSlot: [], topItems: [], deliveryStats: [] }];
}

/** Set up mongo + import models + controller once. */
before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  Order = (await import('../models/Order.js')).default;
  TableSession = (await import('../models/TableSession.js')).default;
  ({ getTodaySummary } = await import('./todayReport.controller.js'));
});

after(async () => {
  await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

// ─── helpers ────────────────────────────────────────────────────────────────

async function makeRestaurant({ businessDayStart = undefined } = {}) {
  const settings = { timezone: 'Asia/Kolkata' };
  if (businessDayStart !== undefined) settings.businessDayStart = businessDayStart;
  return Restaurant.create({
    name: 'Cutover Diner',
    owner: {
      name: 'O',
      email: `owner-${Math.random()}@test.com`,
      phone: '+910000000000',
      passwordHash: 'x',
    },
    settings,
  });
}

/**
 * Capture the $match.createdAt window by intercepting Order.aggregate.
 *
 * getTodaySummary now issues several Order.aggregate calls (operational
 * facets on createdAt, revenue facets on payment.paidAt, plus
 * resolveBillKeysInWindow's own createdAt-matched candidates query) — no
 * longer just one. Collect every captured $match rather than keeping only
 * the last one seen, and read the window off whichever call(s) actually
 * carry createdAt; every one of them derives from the same dateRange, so
 * they must all agree.
 */
async function captureWindow(restaurant, date) {
  const capturedMatches = [];

  const aggSpy = mock.method(Order, 'aggregate', async (pipeline) => {
    const matchStage = pipeline.find((s) => s.$match);
    if (matchStage) capturedMatches.push(matchStage.$match);
    return emptyAggResult();
  });
  const sessSpy = mock.method(TableSession, 'find', () => ({
    select: () => ({ lean: async () => [] }),
  }));

  const rid = String(restaurant._id);
  const req = {
    params: { restaurantId: rid },
    query: { date },
    user: { role: 'owner', restaurantId: rid, id: 'u1' },
  };
  const res = mockRes();
  await getTodaySummary(req, res, (e) => { throw e; });

  aggSpy.mock.restore();
  sessSpy.mock.restore();

  assert.equal(res.statusCode, 200, `Expected 200, got ${res.statusCode}: ${JSON.stringify(res.body)}`);
  const withCreatedAt = capturedMatches.filter((m) => m.createdAt).map((m) => m.createdAt);
  assert.ok(withCreatedAt.length > 0, 'at least one Order.aggregate call matched on createdAt');
  for (const w of withCreatedAt) {
    assert.equal(w.$gte.getTime(), withCreatedAt[0].$gte.getTime(), 'every createdAt-matched call must agree on the window start');
    assert.equal(w.$lt.getTime(), withCreatedAt[0].$lt.getTime(), 'every createdAt-matched call must agree on the window end');
  }
  return withCreatedAt[0];
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('todayReport businessDayStart cutover', () => {
  it('businessDayStart 05:00 shifts the query window by 5h (300 min)', async () => {
    const r = await makeRestaurant({ businessDayStart: '05:00' });
    const window = await captureWindow(r, '2026-06-18');

    // With businessDayStart='05:00' and timezone='Asia/Kolkata' (UTC+5:30):
    // business day 2026-06-18 starts at 2026-06-18T05:00 IST = 2026-06-17T23:30:00Z
    // and ends at 2026-06-19T05:00 IST = 2026-06-18T23:30:00Z
    const expectedStart = new Date('2026-06-17T23:30:00.000Z');
    const expectedEnd = new Date('2026-06-18T23:30:00.000Z');

    assert.equal(
      window.$gte.getTime(), expectedStart.getTime(),
      `start: expected ${expectedStart.toISOString()} got ${window.$gte.toISOString()}`
    );
    assert.equal(
      window.$lt.getTime(), expectedEnd.getTime(),
      `end: expected ${expectedEnd.toISOString()} got ${window.$lt.toISOString()}`
    );
  });

  it('businessDayStart 00:00 (midnight) behaves the same as no businessDayStart (offset=0 preserved)', async () => {
    const rWith00 = await makeRestaurant({ businessDayStart: '00:00' });
    const rWithout = await makeRestaurant({ businessDayStart: undefined });

    const windowWith00 = await captureWindow(rWith00, '2026-06-18');
    const windowWithout = await captureWindow(rWithout, '2026-06-18');

    // Both should equal calendar midnight IST = 2026-06-17T18:30:00Z
    const expectedStart = new Date('2026-06-17T18:30:00.000Z');
    assert.equal(windowWith00.$gte.getTime(), expectedStart.getTime(),
      `00:00 start: expected ${expectedStart.toISOString()} got ${windowWith00.$gte.toISOString()}`);
    assert.equal(windowWithout.$gte.getTime(), expectedStart.getTime(),
      `unset start: expected ${expectedStart.toISOString()} got ${windowWithout.$gte.toISOString()}`);
    assert.equal(windowWith00.$gte.getTime(), windowWithout.$gte.getTime(), '00:00 and unset windows are identical');
    assert.equal(windowWith00.$lt.getTime(), windowWithout.$lt.getTime(), '00:00 and unset end times are identical');
  });

  it('05:00 window includes an order at 01:00 IST next calendar day (business day still open)', async () => {
    // With 05:00 cutover, an order at 01:00 IST on 2026-06-19 (= 19:30Z on 2026-06-18)
    // should be INSIDE the business-day window for 2026-06-18 (ends at 23:30Z).
    const r = await makeRestaurant({ businessDayStart: '05:00' });
    const window = await captureWindow(r, '2026-06-18');

    const orderAt0100ISTNextDay = new Date('2026-06-18T19:30:00.000Z'); // 01:00 IST 2026-06-19
    assert.ok(
      orderAt0100ISTNextDay >= window.$gte && orderAt0100ISTNextDay < window.$lt,
      `01:00 IST next day (${orderAt0100ISTNextDay.toISOString()}) should be inside the 05:00-cutover window [${window.$gte.toISOString()}, ${window.$lt.toISOString()})`
    );
  });

  it('05:00 window excludes an order at 06:00 IST next calendar day (next business day)', async () => {
    // 06:00 IST on 2026-06-19 = 00:30Z on 2026-06-19, which is after the 23:30Z end.
    const r = await makeRestaurant({ businessDayStart: '05:00' });
    const window = await captureWindow(r, '2026-06-18');

    const orderAt0600ISTNextDay = new Date('2026-06-19T00:30:00.000Z'); // 06:00 IST 2026-06-19
    assert.ok(
      !(orderAt0600ISTNextDay >= window.$gte && orderAt0600ISTNextDay < window.$lt),
      `06:00 IST next day (${orderAt0600ISTNextDay.toISOString()}) should be OUTSIDE the 05:00-cutover window [${window.$gte.toISOString()}, ${window.$lt.toISOString()})`
    );
  });

  it('00:00 window excludes an order at 01:00 IST next calendar day', async () => {
    // With calendar-day (00:00 cutover), the window for 2026-06-18 ends at
    // 2026-06-18T18:30Z. Order at 01:00 IST on 2026-06-19 = 19:30Z is after that.
    const r = await makeRestaurant({ businessDayStart: '00:00' });
    const window = await captureWindow(r, '2026-06-18');

    const orderAt0100ISTNextDay = new Date('2026-06-18T19:30:00.000Z'); // 01:00 IST 2026-06-19
    assert.ok(
      !(orderAt0100ISTNextDay >= window.$gte && orderAt0100ISTNextDay < window.$lt),
      `01:00 IST next day should be OUTSIDE calendar-day window [${window.$gte.toISOString()}, ${window.$lt.toISOString()})`
    );
  });
});
