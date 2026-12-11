/**
 * Today's Report controller — unit tests.
 *
 * Mocks Order.aggregate + TableSession.find + Restaurant.findById so the controller
 * runs without I/O. Verifies response shape, role gating, timezone default,
 * covers aggregation, and channel / payment / pipeline bucketing.
 */
import { describe, it, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';

import Order from '../models/Order.js';
import TableSession from '../models/TableSession.js';
import Restaurant from '../models/Restaurant.js';

// 24-char hex — any valid ObjectId string works
const RID = '507f1f77bcf86cd799439011';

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

function findByIdSelectLean(doc) {
  return { select: () => ({ lean: async () => doc }) };
}
function findSelectLean(docs) {
  return { select: () => ({ lean: async () => docs }) };
}

describe('todayReport.controller getTodaySummary', () => {
  let getTodaySummary, _clearSummaryCache;

  before(async () => {
    ({ getTodaySummary, _clearSummaryCache } = await import('./todayReport.controller.js'));
  });

  // These tests reuse the same restaurantId/query/role across `it` blocks with mocked
  // aggregation results, so without clearing, the 15s micro-cache would hand a later
  // test the earlier test's cached response instead of exercising its own mocks.
  beforeEach(() => { _clearSummaryCache(); });

  it('returns fully-shaped payload with totals / channel / payment / topItems / hourly', async () => {
    const restaurant = { _id: RID, segment: 'restro', timezone: 'Asia/Kolkata' };

    // Fake $facet output — Order.aggregate returns [ { totals: [...], pipeline: [...], ... } ]
    const aggResult = [{
      totals: [{ orders: 10, revenue: 4500 }],
      // cancelled is a separate facet now (round-level, independent of the bill-level count).
      cancelledTotals: [{ cancelled: 2, cancelledAmount: 300 }],
      pipeline: [
        { _id: 'received', count: 3 },
        { _id: 'preparing', count: 2 },
        { _id: 'ready', count: 1 },
      ],
      byChannel: [
        { _id: 'dine_in', orders: 6, revenue: 3000 },
        { _id: 'delivery', orders: 2, revenue: 800 },
        { _id: 'counter', orders: 1, revenue: 400 },
        { _id: 'room', orders: 1, revenue: 300 },
      ],
      byPayment: [
        { _id: 'cash', orders: 4, revenue: 2000 },
        { _id: 'upi', orders: 3, revenue: 1500 },
        { _id: null, orders: 2, revenue: 700 },      // unpaid bucket
        { _id: 'manual', orders: 1, revenue: 300 },  // should fold into cash
      ],
      hourly: [
        { _id: 13, orders: 4, revenue: 1800 },
        { _id: 20, orders: 2, revenue: 900 },
      ],
      byTimeSlot: [
        { _id: 'lunch', revenue: 1800 },
        { _id: 'dinner', revenue: 900 },
      ],
      topItems: [
        { _id: { menuItemId: 'm1', name: 'Masala Dosa' }, qty: 6, revenue: 900 },
        { _id: { menuItemId: 'm2', name: 'Filter Coffee' }, qty: 4, revenue: 320 },
      ],
      deliveryStats: [{ _id: null, avgMinutes: 27.4, count: 3 }],
    }];

    const aggSpy = mock.method(Order, 'aggregate', async () => aggResult);
    const sessSpy = mock.method(TableSession, 'find', () =>
      findSelectLean([{ partySize: 4 }, { partySize: 2 }, { partySize: null }])
    );
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean(restaurant));

    try {
      const res = mockRes();
      await getTodaySummary(mockReq(), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);

      const body = res.body;
      assert.equal(body.segment, 'restro');
      assert.equal(body.timezone, 'Asia/Kolkata');
      assert.equal(body.roleView, 'owner');
      assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(body.date));

      // totals
      assert.equal(body.totals.orders, 10);
      assert.equal(body.totals.revenue, 4500);
      assert.equal(body.totals.aov, 450);
      assert.equal(body.totals.cancelled, 2);
      assert.equal(body.totals.cancelledAmount, 300);
      assert.equal(body.totals.coversEstimate, 6); // 4 + 2 + null

      // pipeline
      assert.deepEqual(body.pipeline, { received: 3, preparing: 2, ready: 1 });

      // channels — all four keys always present
      assert.deepEqual(Object.keys(body.byChannel).sort(), ['counter', 'delivery', 'dine_in', 'room']);
      assert.equal(body.byChannel.dine_in.orders, 6);
      assert.equal(body.byChannel.room.revenue, 300);

      // payments — manual folds into cash; null → unpaid
      assert.equal(body.byPayment.cash.orders, 5);      // 4 + 1 manual
      assert.equal(body.byPayment.cash.revenue, 2300);  // 2000 + 300 manual
      assert.equal(body.byPayment.upi.orders, 3);
      assert.equal(body.byPayment.unpaid.orders, 2);
      assert.equal(body.byPayment.card.orders, 0);

      // hourly — 24 entries, sparse-filled
      assert.equal(body.hourly.length, 24);
      assert.equal(body.hourly[13].orders, 4);
      assert.equal(body.hourly[0].orders, 0);
      assert.equal(body.hourly[20].revenue, 900);

      // timeslot — all four keys
      assert.deepEqual(Object.keys(body.byTimeSlot).sort(), ['breakfast', 'dinner', 'late_night', 'lunch']);
      assert.equal(body.byTimeSlot.lunch, 1800);
      assert.equal(body.byTimeSlot.breakfast, 0);

      // top items
      assert.equal(body.topItems.length, 2);
      assert.equal(body.topItems[0].name, 'Masala Dosa');
      assert.equal(body.topItems[0].qty, 6);

      // deliveryAvgMinutes rounded
      assert.equal(body.deliveryAvgMinutes, 27);
    } finally {
      aggSpy.mock.restore();
      sessSpy.mock.restore();
      restSpy.mock.restore();
    }
  });

  it('returns zero-filled shape when there are no orders today', async () => {
    const restaurant = { _id: RID, segment: 'cafe', timezone: 'Asia/Kolkata' };
    const aggResult = [{
      totals: [],
      pipeline: [],
      byChannel: [],
      byPayment: [],
      hourly: [],
      byTimeSlot: [],
      topItems: [],
      deliveryStats: [],
    }];

    const aggSpy = mock.method(Order, 'aggregate', async () => aggResult);
    const sessSpy = mock.method(TableSession, 'find', () => findSelectLean([]));
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean(restaurant));

    try {
      const res = mockRes();
      await getTodaySummary(mockReq(), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);

      const body = res.body;
      assert.equal(body.totals.orders, 0);
      assert.equal(body.totals.revenue, 0);
      assert.equal(body.totals.aov, 0);
      assert.equal(body.totals.coversEstimate, 0);
      assert.deepEqual(body.pipeline, { received: 0, preparing: 0, ready: 0 });
      assert.equal(body.hourly.length, 24);
      assert.equal(body.topItems.length, 0);
      assert.equal(body.deliveryAvgMinutes, null);
      // channel + payment templates still present with zero buckets
      assert.equal(body.byChannel.dine_in.orders, 0);
      assert.equal(body.byPayment.cash.orders, 0);
    } finally {
      aggSpy.mock.restore();
      sessSpy.mock.restore();
      restSpy.mock.restore();
    }
  });

  it('rejects wrong-restaurant access with 403', async () => {
    const req = mockReq();
    req.user.restaurantId = '507f1f77bcf86cd799439999'; // different rid
    const res = mockRes();
    let captured;
    await getTodaySummary(req, res, (err) => { captured = err; });
    assert.equal(captured?.status, 403);
  });

  it('returns 400 on malformed ?date= query', async () => {
    const restaurant = { _id: RID, segment: 'restro', timezone: 'Asia/Kolkata' };
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean(restaurant));
    try {
      const res = mockRes();
      await getTodaySummary(mockReq({ query: { date: 'not-a-date' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 400);
      assert.ok(/date/i.test(res.body.error));
    } finally {
      restSpy.mock.restore();
    }
  });

  it('returns 404 when restaurant not found', async () => {
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean(null));
    try {
      const res = mockRes();
      await getTodaySummary(mockReq(), res, (e) => { throw e; });
      assert.equal(res.statusCode, 404);
    } finally {
      restSpy.mock.restore();
    }
  });

  it('channel $group routes tableType=room to "room" bucket regardless of orderType', async () => {
    // Verify the pipeline logic itself (not just the response shaping): the $cond
    // must check tableType === 'room' FIRST so a room-service order stamped with
    // orderType='dine_in' still lands in the room bucket.
    const restaurant = { _id: RID, segment: 'restro', timezone: 'Asia/Kolkata' };
    let capturedPipeline = null;
    const aggSpy = mock.method(Order, 'aggregate', async (p) => {
      // getTodaySummary makes a 2nd aggregate call (serviceSpeed prep) with no $facet —
      // capture only the $facet pipeline so this assertion checks the right one.
      if (Array.isArray(p) && p.some((s) => s.$facet)) capturedPipeline = p;
      return [{
        totals: [], pipeline: [], byChannel: [], byPayment: [], hourly: [],
        byTimeSlot: [], topItems: [], deliveryStats: [],
      }];
    });
    const sessSpy = mock.method(TableSession, 'find', () => findSelectLean([]));
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean(restaurant));

    try {
      const res = mockRes();
      await getTodaySummary(mockReq(), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);

      const facet = capturedPipeline.find((s) => s.$facet)?.$facet;
      assert.ok(facet?.byChannel, 'byChannel facet present');
      const group = facet.byChannel.find((s) => s.$group)?.$group;
      assert.ok(group, 'byChannel has a $group stage');

      // Bill-level channel counts: the first $group keys by { ch, bill } so a multi-round
      // bill counts once. The channel expression lives at _id.ch.
      // Assert shape: _id.ch = $cond( tableType == 'room', 'room', orderType )
      const cond = group._id?.ch?.$cond;
      assert.ok(Array.isArray(cond), 'channel _id.ch uses $cond array form');
      assert.deepEqual(cond[0], { $eq: ['$tableType', 'room'] }, 'tableType check is first');
      assert.equal(cond[1], 'room', 'room bucket is the then branch');
      assert.deepEqual(cond[2], { $ifNull: ['$orderType', 'dine_in'] }, 'orderType is the fallback');
    } finally {
      aggSpy.mock.restore();
      sessSpy.mock.restore();
      restSpy.mock.restore();
    }
  });

  it('echoes roleView=manager for manager callers', async () => {
    const restaurant = { _id: RID, segment: 'restro', timezone: 'Asia/Kolkata' };
    const aggSpy = mock.method(Order, 'aggregate', async () => [{
      totals: [], pipeline: [], byChannel: [], byPayment: [], hourly: [],
      byTimeSlot: [], topItems: [], deliveryStats: [],
    }]);
    const sessSpy = mock.method(TableSession, 'find', () => findSelectLean([]));
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean(restaurant));
    try {
      const res = mockRes();
      await getTodaySummary(mockReq({ role: 'manager' }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.roleView, 'manager');
    } finally {
      aggSpy.mock.restore();
      sessSpy.mock.restore();
      restSpy.mock.restore();
    }
  });

  it('default (no query) → meta day/today/live, single-day window', async () => {
    const restaurant = { _id: RID, segment: 'restro', timezone: 'Asia/Kolkata' };
    const aggSpy = mock.method(Order, 'aggregate', async () => [{ totals:[],pipeline:[],byChannel:[],byPayment:[],hourly:[],byTimeSlot:[],topItems:[],deliveryStats:[] }]);
    const sessSpy = mock.method(TableSession, 'find', () => findSelectLean([]));
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean(restaurant));
    try {
      const res = mockRes();
      await getTodaySummary(mockReq(), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      const m = res.body.meta;
      assert.equal(m.mode, 'day');
      assert.equal(m.preset, 'today');
      assert.equal(m.isLive, true);
      assert.equal(m.from, m.to);
      assert.equal(m.days, 1);
      assert.equal(m.label, 'Today');
      assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(m.today));
      assert.equal(res.body.date, m.from);
    } finally { aggSpy.mock.restore(); sessSpy.mock.restore(); restSpy.mock.restore(); }
  });

  it('?preset=yesterday → past single day, isLive=false', async () => {
    const restaurant = { _id: RID, segment: 'restro', timezone: 'Asia/Kolkata' };
    const aggSpy = mock.method(Order, 'aggregate', async () => [{ totals:[],pipeline:[],byChannel:[],byPayment:[],hourly:[],byTimeSlot:[],topItems:[],deliveryStats:[] }]);
    const sessSpy = mock.method(TableSession, 'find', () => findSelectLean([]));
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean(restaurant));
    try {
      const res = mockRes();
      await getTodaySummary(mockReq({ query: { preset: 'yesterday' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      const m = res.body.meta;
      assert.equal(m.mode, 'day');
      assert.equal(m.preset, 'yesterday');
      assert.equal(m.isLive, false);
      assert.equal(m.days, 1);
      assert.equal(m.label, 'Yesterday');
      assert.ok(m.from < m.today);
    } finally { aggSpy.mock.restore(); sessSpy.mock.restore(); restSpy.mock.restore(); }
  });

  it('?preset=this_month → range to-date, from=1st, to=today, live', async () => {
    const restaurant = { _id: RID, segment: 'restro', timezone: 'Asia/Kolkata' };
    const aggSpy = mock.method(Order, 'aggregate', async () => [{ totals:[],pipeline:[],byChannel:[],byPayment:[],hourly:[],byTimeSlot:[],topItems:[],deliveryStats:[] }]);
    const sessSpy = mock.method(TableSession, 'find', () => findSelectLean([]));
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean(restaurant));
    try {
      const res = mockRes();
      await getTodaySummary(mockReq({ query: { preset: 'this_month' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      const m = res.body.meta;
      assert.equal(m.mode, 'range');
      assert.equal(m.preset, 'this_month');
      assert.equal(m.label, 'This month');
      assert.ok(m.from.endsWith('-01'));
      assert.equal(m.to, m.today);
      assert.equal(m.isLive, true);
    } finally { aggSpy.mock.restore(); sessSpy.mock.restore(); restSpy.mock.restore(); }
  });

  it('?preset=this_week → range to-date starting Monday', async () => {
    const restaurant = { _id: RID, segment: 'restro', timezone: 'Asia/Kolkata' };
    const aggSpy = mock.method(Order, 'aggregate', async () => [{ totals:[],pipeline:[],byChannel:[],byPayment:[],hourly:[],byTimeSlot:[],topItems:[],deliveryStats:[] }]);
    const sessSpy = mock.method(TableSession, 'find', () => findSelectLean([]));
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean(restaurant));
    try {
      const res = mockRes();
      await getTodaySummary(mockReq({ query: { preset: 'this_week' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      const m = res.body.meta;
      assert.equal(m.mode, 'range');
      assert.equal(m.preset, 'this_week');
      assert.equal(m.label, 'This week');
      assert.equal(m.to, m.today);
      // from is a Monday and on/before today
      assert.ok(m.from <= m.today);
      const dow = new Date(`${m.from}T00:00:00Z`).getUTCDay();
      assert.equal(dow, 1); // Monday
    } finally { aggSpy.mock.restore(); sessSpy.mock.restore(); restSpy.mock.restore(); }
  });

  it('custom ?from&to → range, inclusive days', async () => {
    const restaurant = { _id: RID, segment: 'restro', timezone: 'Asia/Kolkata' };
    const aggSpy = mock.method(Order, 'aggregate', async () => [{ totals:[],pipeline:[],byChannel:[],byPayment:[],hourly:[],byTimeSlot:[],topItems:[],deliveryStats:[] }]);
    const sessSpy = mock.method(TableSession, 'find', () => findSelectLean([]));
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean(restaurant));
    try {
      const res = mockRes();
      await getTodaySummary(mockReq({ query: { from: '2020-01-01', to: '2020-01-10' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      const m = res.body.meta;
      assert.equal(m.mode, 'range');
      assert.equal(m.from, '2020-01-01');
      assert.equal(m.to, '2020-01-10');
      assert.equal(m.days, 10);
      assert.equal(m.preset, null);
      assert.equal(m.isLive, false);
    } finally { aggSpy.mock.restore(); sessSpy.mock.restore(); restSpy.mock.restore(); }
  });

  it('rejects from>to, >92-day range, and unknown preset with 400', async () => {
    const restaurant = { _id: RID, segment: 'restro', timezone: 'Asia/Kolkata' };
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean(restaurant));
    try {
      let res = mockRes();
      await getTodaySummary(mockReq({ query: { from: '2020-02-01', to: '2020-01-01' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 400);
      assert.match(res.body.error, /on or before/i);

      res = mockRes();
      await getTodaySummary(mockReq({ query: { from: '2020-01-01', to: '2020-12-31' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 400);
      assert.match(res.body.error, /max 92 days/i);

      res = mockRes();
      await getTodaySummary(mockReq({ query: { preset: 'this_decade' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 400);
      assert.match(res.body.error, /preset/i);
    } finally { restSpy.mock.restore(); }
  });
});
