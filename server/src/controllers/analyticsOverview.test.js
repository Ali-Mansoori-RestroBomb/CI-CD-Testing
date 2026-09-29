import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Order, getOverview;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Order } = await import('../models/Order.js'));
  await import('../models/Restaurant.js');
  ({ getOverview } = await import('./analytics.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await Order.deleteMany({}); });
function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

/**
 * tokenNumber + tokenMintedAt are set explicitly, not left to the pre-save hook.
 * A bill lands on the business day of its TOKEN (see analyticsMatch), and the
 * hook stamps that field with the real clock — so a fixture dated last July
 * would otherwise be filed under whatever day the suite happens to run.
 */
let __tok = 0;
async function order(rid, total, iso, internal = false) {
  const at = new Date(iso);
  return Order.create({ restaurantId: rid, orderType: 'counter', total, createdAt: at, items: [], status: 'served', tokenNumber: ++__tok, tokenMintedAt: at, payment: { status: 'paid', paidAt: at }, ...(internal ? { internal: { isInternal: true } } : {}) });
}

describe('getOverview comparison + hourly', () => {
  it('returns comparison over the preceding same-length range, excluding internal', async () => {
    const rid = new mongoose.Types.ObjectId();
    await order(rid, 1000, '2026-07-02T10:00:00Z');           // current window
    await order(rid, 500, '2026-06-28T10:00:00Z');            // prior window (7-day span before)
    await order(rid, 9999, '2026-07-02T10:00:00Z', true);     // internal — excluded
    const req = { params: { restaurantId: String(rid) }, user: { restaurantId: String(rid), role: 'owner' }, query: { from: '2026-07-01', to: '2026-07-07' } };
    const res = mockRes();
    await getOverview(req, res, (e) => { if (e) throw e; });
    assert.equal(res.body.totalRevenue, 1000);          // internal excluded
    assert.ok(res.body.comparison, 'has comparison block');
    assert.equal(res.body.comparison.totalRevenue, 500); // prior window
  });

  it('returns hourly (IST wall-clock) for a single-day range', async () => {
    const rid = new mongoose.Types.ObjectId();
    await order(rid, 300, '2026-07-05T07:30:00Z'); // 13:00 IST → hour 13
    await order(rid, 200, '2026-07-05T14:30:00Z'); // 20:00 IST → hour 20
    const req = { params: { restaurantId: String(rid) }, user: { restaurantId: String(rid), role: 'owner' }, query: { from: '2026-07-05', to: '2026-07-05' } };
    const res = mockRes();
    await getOverview(req, res, (e) => { if (e) throw e; });
    assert.ok(Array.isArray(res.body.hourly), 'has hourly array');
    assert.equal(res.body.hourly.find((h) => h.hour === 13)?.revenue, 300);
    assert.equal(res.body.hourly.find((h) => h.hour === 20)?.revenue, 200);
  });

  it('groups daily by the IST business day, not the UTC calendar day', async () => {
    const rid = new mongoose.Types.ObjectId();
    // 2026-07-05T20:00Z = 2026-07-06 01:30 IST → belongs to business day 2026-07-06
    await order(rid, 400, '2026-07-05T20:00:00Z');
    const req = { params: { restaurantId: String(rid) }, user: { restaurantId: String(rid), role: 'owner' }, query: { from: '2026-07-05', to: '2026-07-06' } };
    const res = mockRes();
    await getOverview(req, res, (e) => { if (e) throw e; });
    const dates = res.body.daily.map((d) => d.date);
    assert.ok(dates.includes('2026-07-06'), `expected IST day 2026-07-06 in ${JSON.stringify(dates)}`);
    assert.ok(!dates.includes('2026-07-05'), 'UTC day 2026-07-05 must NOT be the bucket');
  });

  it('a running (unsettled) order contributes nothing until paid', async () => {
    const rid = new mongoose.Types.ObjectId();
    await Order.create({
      restaurantId: rid, orderType: 'counter', total: 999, createdAt: new Date('2026-07-05T10:00:00Z'),
      items: [], status: 'served',
      // no payment.status — still running
    });
    const req = { params: { restaurantId: String(rid) }, user: { restaurantId: String(rid), role: 'owner' }, query: { from: '2026-07-05', to: '2026-07-05' } };
    const res = mockRes();
    await getOverview(req, res, (e) => { if (e) throw e; });
    assert.equal(res.body.totalRevenue, 0);
    assert.equal(res.body.orderCount, 0);
  });

  it('a dine-in table with 3 rounds counts as ONE order, not 3', async () => {
    const rid = new mongoose.Types.ObjectId();
    const sessionId = new mongoose.Types.ObjectId();
    const at = new Date('2026-07-05T10:00:00Z');
    for (const total of [100, 50, 25]) {
      await Order.create({
        restaurantId: rid, sessionId, orderType: 'dine_in', tableType: 'dine_in',
        total, createdAt: at, items: [], status: 'served',
        tokenNumber: 7, tokenMintedAt: at, // one bill, one token day across its rounds
        payment: { status: 'paid', paidAt: at },
      });
    }
    const req = { params: { restaurantId: String(rid) }, user: { restaurantId: String(rid), role: 'owner' }, query: { from: '2026-07-05', to: '2026-07-05' } };
    const res = mockRes();
    await getOverview(req, res, (e) => { if (e) throw e; });
    assert.equal(res.body.orderCount, 1, 'one bill, not 3 rounds');
    assert.equal(res.body.totalRevenue, 175, 'revenue still sums every round');
  });
});

/**
 * Analytics keeps its own copy of the settled-order match (a narrower status
 * set), so when the day rule moved from payment.paidAt to the bill's token day
 * this file's copy was missed. For one day Analytics reported ₹9,779 and six
 * bills MORE than Dashboard and Reports at Jalaram — the six tables carried
 * over from the previous night, which every other surface had already stopped
 * counting as today's.
 */
describe('getOverview dates a bill by its token day, like every other surface', () => {
  /** Carried over from the night before: yesterday's token, settled after midnight. */
  const carryOver = (rid) => Order.create({
    restaurantId: rid, orderType: 'dine_in', tableType: 'dine_in', total: 9779,
    items: [], status: 'served',
    tokenNumber: 206,
    tokenMintedAt: new Date('2026-07-04T14:00:00Z'), // 19:30 IST on the 4th
    createdAt: new Date('2026-07-04T14:00:00Z'),
    payment: { status: 'paid', paidAt: new Date('2026-07-04T19:00:00Z') }, // 00:30 IST on the 5th
  });

  const ask = async (rid, ymd) => {
    const req = { params: { restaurantId: String(rid) }, user: { restaurantId: String(rid), role: 'owner' }, query: { from: ymd, to: ymd } };
    const res = mockRes();
    await getOverview(req, res, (e) => { if (e) throw e; });
    return res.body;
  };

  it('a carried-over bill does NOT count on the day it was paid', async () => {
    const rid = new mongoose.Types.ObjectId();
    await carryOver(rid);
    const body = await ask(rid, '2026-07-05');
    assert.equal(body.totalRevenue, 0, 'its number says the 4th, so its money must not land on the 5th');
    assert.equal(body.orderCount, 0);
  });

  it('it counts on the day its token belongs to', async () => {
    const rid = new mongoose.Types.ObjectId();
    await carryOver(rid);
    const body = await ask(rid, '2026-07-04');
    assert.equal(body.totalRevenue, 9779);
    assert.equal(body.orderCount, 1);
  });

  it('a bill renumbered into the new day counts there, with its new token', async () => {
    const rid = new mongoose.Types.ObjectId();
    await Order.create({
      restaurantId: rid, orderType: 'dine_in', tableType: 'dine_in', total: 500,
      items: [], status: 'served',
      tokenNumber: 1,
      tokenMintedAt: new Date('2026-07-04T18:31:00Z'), // rollover cron, just after IST midnight
      createdAt: new Date('2026-07-04T14:00:00Z'),
      payment: { status: 'paid', paidAt: new Date('2026-07-04T19:00:00Z') },
    });
    assert.equal((await ask(rid, '2026-07-05')).totalRevenue, 500, 'renumbered into the 5th');
    assert.equal((await ask(rid, '2026-07-04')).totalRevenue, 0, 'and off the 4th');
  });

  it('a legacy bill with no token day still counts by settlement, so history does not move', async () => {
    const rid = new mongoose.Types.ObjectId();
    await Order.create({
      restaurantId: rid, orderType: 'counter', total: 250, items: [], status: 'served',
      tokenNumber: 88, tokenMintedAt: null,
      createdAt: new Date('2026-07-04T14:00:00Z'),
      payment: { status: 'paid', paidAt: new Date('2026-07-04T19:00:00Z') }, // 00:30 IST on the 5th
    });
    assert.equal((await ask(rid, '2026-07-05')).totalRevenue, 250, 'falls back to paidAt, exactly as before');
  });
});

