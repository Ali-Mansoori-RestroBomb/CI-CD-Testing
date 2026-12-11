// print-agent-desktop/test/hubTables.test.js
//
// C4 of the whole-plan final review: the dine-in POS surface did not exist on the hub.
//
// Plan 2A deferred `/orders/active-by-table` and `/offers` verbatim "until Plan 2B
// decides how open sessions and unsettled orders reach the snapshot". 2B never did, so
// both answered the hub's 503 catch-all, `useSpotMapData` fell through to
// `tData?.tables || tData || []` and the spot map rendered ZERO spots. There was no way
// to punch a dine-in order on the hub at all — for the store type the spec itself
// nominates as the pilot (70 spots, four halls).
//
// The response shapes here are checked against the CLOUD controllers, not invented:
// `getActiveOrdersByTable` (server/src/controllers/order.controller.js) sends
// `{ tables, requireTableOccupancy, waitingCount, waitlist }` and `listOffers`
// (offer.controller.js) sends `{ offers }`. A past defect on this branch returned
// `{tables:[]}` where the cloud returns a bare array; `useSpotMapData` tolerates both,
// which is exactly why the parity has to be asserted rather than trusted.

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { startHubServer } from '../src/hub/server.js';

const PASSWORD = 'shift-pass';

const T_RUNNING = 't-running';   // a table with a session open since before the outage
const T_FREE = 't-free';         // nothing on it
const T_BOTH = 't-both';         // a pre-outage bill AND a punch taken on the hub
const SESSION_RUNNING = 'sess-running';
const SESSION_BOTH = 'sess-both';

const SNAPSHOT = {
  version: 'tables-1',
  restaurant: {
    name: 'Jalaram', settings: { timezone: 'Asia/Kolkata', requireTableOccupancy: true },
  },
  categories: ['South Indian'],
  menuItems: [
    { _id: 'm-dosa', name: 'Masala Dosa', category: 'South Indian', price: 120, prepTime: 12, isAvailable: true },
    { _id: 'm-coffee', name: 'Filter Coffee', category: 'South Indian', price: 60, prepTime: 4, isAvailable: true },
  ],
  tables: [
    { _id: T_RUNNING, tableNumber: 1, label: 'T1', floorOrWing: 'Ground', isAc: true, capacity: 4, tableType: 'dine_in' },
    { _id: T_FREE, tableNumber: 2, label: 'T2', floorOrWing: 'Ground', isAc: false, capacity: 2, tableType: 'dine_in' },
    { _id: T_BOTH, tableNumber: 3, label: 'T3', floorOrWing: 'First', isAc: false, capacity: 6, tableType: 'dine_in' },
  ],
  staff: [{
    id: 's1', restaurantId: 'r1', name: 'Captain', email: 'c@x.com', role: 'captain',
    passwordHash: bcrypt.hashSync(PASSWORD, 8),
  }],
  openSessions: [
    {
      _id: SESSION_RUNNING, tableId: T_RUNNING, startedAt: '2026-09-03T12:00:00.000Z',
      billRequestedAt: null, paymentStatus: 'unpaid', manualDiscountAmount: null, mergedTableIds: [],
    },
    {
      _id: SESSION_BOTH, tableId: T_BOTH, startedAt: '2026-09-03T12:30:00.000Z',
      billRequestedAt: '2026-09-03T13:15:00.000Z', paymentStatus: 'unpaid', manualDiscountAmount: 40, mergedTableIds: [],
    },
  ],
  openOrders: [
    {
      _id: 'o-1', orderNumber: 'ORD-0101', status: 'preparing', sessionId: SESSION_RUNNING,
      tableId: T_RUNNING, customerName: 'Riya', total: 240, createdAt: '2026-09-03T12:05:00.000Z',
      items: [{ menuItemId: 'm-dosa', name: 'Masala Dosa', quantity: 2, price: 120 }],
    },
    {
      _id: 'o-2', orderNumber: 'ORD-0102', status: 'served', sessionId: SESSION_BOTH,
      tableId: T_BOTH, customerName: null, total: 180, createdAt: '2026-09-03T12:35:00.000Z',
      items: [{ menuItemId: 'm-coffee', name: 'Filter Coffee', quantity: 3, price: 60 }],
    },
  ],
  offers: [
    {
      _id: 'off-live', label: 'Always on', type: 'percentage', value: 10, isActive: true,
      startAt: '2020-01-01T00:00:00.000Z', endAt: '2040-01-01T00:00:00.000Z',
    },
    {
      // start === end makes `mins >= start && mins < end` false at every minute of every
      // day — a deterministic "not live now" that never depends on when the suite runs.
      _id: 'off-windowed', label: 'Never in window', type: 'fixed', value: 50, isActive: true,
      startAt: '2020-01-01T00:00:00.000Z', endAt: '2040-01-01T00:00:00.000Z',
      dailyWindow: { start: 600, end: 600 },
    },
    {
      _id: 'off-ended', label: 'Ended', type: 'fixed', value: 20, isActive: true,
      startAt: '2020-01-01T00:00:00.000Z', endAt: '2020-02-01T00:00:00.000Z',
    },
  ],
};

let dir, hub, base, cookie;

const get = (p) => fetch(`${base}/api/v1${p}`, { headers: { cookie } });

const punch = (clientOpId, tableId, items) => fetch(`${base}/api/v1/hub/ops`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', cookie },
  body: JSON.stringify({
    clientOpId, opType: 'create_order', ref: null, deviceId: 'captain-tab',
    clientTs: '2026-09-03T13:00:00.000Z',
    payload: { orderType: 'dine_in', tableId, items },
  }),
});

const op = (body) => fetch(`${base}/api/v1/hub/ops`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', cookie },
  body: JSON.stringify({ deviceId: 'captain-tab', clientTs: '2026-09-03T13:05:00.000Z', ...body }),
});

/** The tile for one table out of the response. */
const tile = (body, tableId) => body.tables.find((t) => String(t.tableId) === tableId);

describe('the hub serves the dine-in floor', () => {
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubtables-'));
    fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'VERSION'), 'v1');
    fs.writeFileSync(path.join(dir, 'files', 'index.html'), '<html><head></head><body>POS</body></html>');
    fs.writeFileSync(path.join(dir, 'snapshot.json'), JSON.stringify(SNAPSHOT));
    hub = await startHubServer({ port: 0, bundleDir: dir, snapshotDir: dir, info: () => ({}) });
    base = `http://127.0.0.1:${hub.port}`;
    const r = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'c@x.com', password: PASSWORD }),
    });
    cookie = r.headers.get('set-cookie');
  });
  after(async () => { await hub?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  describe('GET /orders/active-by-table', () => {
    test('answers at all — the spot map had no data source on the hub', async () => {
      const r = await get(`/restaurants/r1/orders/active-by-table`);
      assert.equal(r.status, 200, 'a 503 here is why the spot map rendered zero spots');
    });

    test('the response shape matches the cloud controller exactly', async () => {
      const body = await (await get('/restaurants/r1/orders/active-by-table')).json();
      // getActiveOrdersByTable's own res.json — these four keys, `tables` an array.
      assert.deepEqual(Object.keys(body).sort(), ['requireTableOccupancy', 'tables', 'waitingCount', 'waitlist']);
      assert.ok(Array.isArray(body.tables), 'a bare array under `tables`, as the cloud sends');
      assert.ok(Array.isArray(body.waitlist));
      assert.equal(typeof body.waitingCount, 'number');
      assert.equal(body.requireTableOccupancy, true, 'echoed from the shop settings, like the cloud');
    });

    test('EVERY table is a spot — a free one included, or the grid is empty', async () => {
      const body = await (await get('/restaurants/r1/orders/active-by-table')).json();
      assert.equal(body.tables.length, 3);
      assert.deepEqual(body.tables.map((t) => t.tableNumber), [1, 2, 3]);
    });

    test('a free spot carries the fields the grid draws it from', async () => {
      const body = await (await get('/restaurants/r1/orders/active-by-table')).json();
      const t = tile(body, T_FREE);
      assert.equal(t.status, 'free');
      assert.equal(t.hasOpenSession, false);
      assert.equal(t.label, 'T2');
      assert.equal(t.isAc, false);
      assert.equal(t.floorOrWing, 'Ground');
      assert.equal(t.capacity, 2);
      assert.equal(t.tableType, 'dine_in');
    });

    test('a table whose bill was already running before the outage shows it', async () => {
      const body = await (await get('/restaurants/r1/orders/active-by-table')).json();
      const t = tile(body, T_RUNNING);
      assert.equal(t.hasOpenSession, true);
      assert.equal(t.status, 'preparing', 'the active order’s own status, as the cloud does');
      assert.equal(t.runningTotal, 240);
      assert.equal(t.customerName, 'Riya');
      assert.equal(t.orderNumber, 'ORD-0101');
      assert.equal(new Date(t.sessionStartedAt).toISOString(), '2026-09-03T12:00:00.000Z');
      // 12, not 24. The cloud's getActiveOrdersByTable sums `prepMap.get(item.menuItemId)`
      // over the order's LINES with no quantity factor, and this must agree with it or a
      // spot would change colour the moment connectivity came back. Parity with the
      // cloud beats what the arithmetic arguably ought to be — that is a separate
      // argument, to be had on the cloud where the rule lives.
      assert.equal(t.prepMinutes, 12, 'one Masala Dosa line at 12 minutes — drives the overdue colour');
    });

    test('a bill asked for before the outage still reads as asked for', async () => {
      const body = await (await get('/restaurants/r1/orders/active-by-table')).json();
      const t = tile(body, T_BOTH);
      assert.equal(t.billRequested, true);
      assert.equal(t.hasManualDiscount, true);
      assert.equal(t.manualDiscountAmount, 40);
      assert.equal(t.status, 'pending_bill', 'no active order left on the session');
    });
  });

  describe('the op-log is overlaid on the snapshot — the running bill plus what has been punched since', () => {
    test('a spot free before the outage shows the order a captain punches on the hub', async () => {
      await punch('t-punch-1', T_FREE, [{ menuItemId: 'm-dosa', quantity: 1, price: 120 }]);
      const body = await (await get('/restaurants/r1/orders/active-by-table')).json();
      const t = tile(body, T_FREE);
      assert.equal(t.status, 'received', 'a free spot with a punch on it is Making, not Free');
      assert.equal(t.runningTotal, 120);
    });

    test('a spot with BOTH a pre-outage bill and a hub punch shows the SUM', async () => {
      await punch('t-punch-2', T_BOTH, [{ menuItemId: 'm-coffee', quantity: 2, price: 60 }]);
      const body = await (await get('/restaurants/r1/orders/active-by-table')).json();
      const t = tile(body, T_BOTH);
      assert.equal(t.runningTotal, 300, '180 already on the bill + 120 punched on the hub');
      assert.equal(t.hasOpenSession, true);
    });

    test('a second punch on the same spot adds to it rather than replacing it', async () => {
      await punch('t-punch-3', T_FREE, [{ menuItemId: 'm-coffee', quantity: 1, price: 60 }]);
      const body = await (await get('/restaurants/r1/orders/active-by-table')).json();
      assert.equal(tile(body, T_FREE).runningTotal, 180);
    });

    test('settling on the hub frees the spot', async () => {
      await op({ clientOpId: 't-bill-1', opType: 'bill_done', tableId: T_FREE, payload: {} });
      const body = await (await get('/restaurants/r1/orders/active-by-table')).json();
      const t = tile(body, T_FREE);
      assert.equal(t.status, 'free');
      assert.equal(t.runningTotal, 0);
    });

    test('a transfer moves a hub punch to the spot it was moved to', async () => {
      await punch('t-punch-4', T_RUNNING, [{ menuItemId: 'm-coffee', quantity: 1, price: 60 }]);
      const beforeMove = await (await get('/restaurants/r1/orders/active-by-table')).json();
      assert.equal(tile(beforeMove, T_RUNNING).runningTotal, 300, '240 on the bill + 60 punched');

      await op({
        clientOpId: 't-move-1', opType: 'transfer_session', tableId: T_RUNNING, targetTableId: T_BOTH, payload: {},
      });
      const afterMove = await (await get('/restaurants/r1/orders/active-by-table')).json();
      assert.equal(tile(afterMove, T_RUNNING).runningTotal, 240, 'the hub punch left this spot');
      assert.equal(tile(afterMove, T_BOTH).runningTotal, 360, '300 + the 60 that moved across');
    });
  });

  describe('GET /offers', () => {
    test('answers with the cloud’s shape — { offers }, not a bare array', async () => {
      const body = await (await get('/restaurants/r1/offers')).json();
      // listOffers (offer.controller.js) sends `res.json({ offers })`. useSpotMapData
      // reads `oData?.offers` first, so a bare array would silently give it nothing.
      assert.deepEqual(Object.keys(body), ['offers']);
      assert.ok(Array.isArray(body.offers));
      assert.equal(body.offers.length, 3, 'unfiltered, every offer in the snapshot');
    });

    test('activeOnly=true applies the same live-now rule the cloud does', async () => {
      const body = await (await get('/restaurants/r1/offers?activeOnly=true')).json();
      const labels = body.offers.map((o) => o.label).sort();
      assert.deepEqual(labels, ['Always on'],
        'an ended offer and one outside its daily window are not live now');
    });
  });

  describe('both routes are behind the session, like every other read', () => {
    for (const p of ['/restaurants/r1/orders/active-by-table', '/restaurants/r1/offers']) {
      test(`${p} is 401 without a session`, async () => {
        assert.equal((await fetch(`${base}/api/v1${p}`)).status, 401);
      });
    }
  });
});

describe('a hub whose snapshot predates this plan still serves a floor', () => {
  let dir2, hub2, base2, cookie2;
  before(async () => {
    dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubtables-old-'));
    fs.mkdirSync(path.join(dir2, 'files'), { recursive: true });
    fs.writeFileSync(path.join(dir2, 'VERSION'), 'v1');
    fs.writeFileSync(path.join(dir2, 'files', 'index.html'), '<html><head></head><body>POS</body></html>');
    // No openSessions / openOrders / offers keys at all — what a hub that synced before
    // this deploy has sitting on its disk. It must degrade to "every spot is free",
    // not throw: this process also does every store's printing.
    const { openSessions, openOrders, offers, ...old } = SNAPSHOT;
    fs.writeFileSync(path.join(dir2, 'snapshot.json'), JSON.stringify({ ...old, version: 'old-1' }));
    hub2 = await startHubServer({ port: 0, bundleDir: dir2, snapshotDir: dir2, info: () => ({}) });
    base2 = `http://127.0.0.1:${hub2.port}`;
    const r = await fetch(`${base2}/api/v1/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'c@x.com', password: PASSWORD }),
    });
    cookie2 = r.headers.get('set-cookie');
  });
  after(async () => { await hub2?.close(); fs.rmSync(dir2, { recursive: true, force: true }); });

  test('every spot is free, and the grid still draws', async () => {
    const body = await (await fetch(`${base2}/api/v1/restaurants/r1/orders/active-by-table`, { headers: { cookie: cookie2 } })).json();
    assert.equal(body.tables.length, 3);
    assert.ok(body.tables.every((t) => t.status === 'free'));
  });

  test('offers comes back empty rather than failing', async () => {
    const r = await fetch(`${base2}/api/v1/restaurants/r1/offers`, { headers: { cookie: cookie2 } });
    assert.equal(r.status, 200);
    assert.deepEqual((await r.json()).offers, []);
  });
});

/**
 * A copied rule needs a drift guard, not a comment. `isOfferLiveNow` now exists twice —
 * server/src/services/offerTiming.js and print-agent-desktop/src/hub/offerTiming.js —
 * because the agent cannot import across the package boundary at RUNTIME (`pkg` bundles
 * this package alone). A test can, so it does: both implementations are run over the
 * same offers at the same instants and must agree, exactly the way
 * client/src/services/__tests__/hubOrders.test.js imports the agent's own opToOrder to
 * stop that pair drifting.
 *
 * It SWEEPS the clock rather than asking once. A single "now" only exercises whichever
 * branch happens to be live when the suite runs, and the boundary conditions — the exact
 * minute a window opens, the exact minute it closes, the wrap in an overnight window —
 * are precisely where two copies of a rule drift apart without anyone noticing. Checked
 * by breaking one copy's `>=` to `>` and confirming this fails.
 */
describe('the hub\u2019s copy of isOfferLiveNow agrees with the cloud\u2019s', () => {
  /** A Date at exactly `mins` past midnight IST on the given day offset. IST is UTC+5:30. */
  const istAt = (mins, dayOffset = 0) => new Date(
    Date.UTC(2026, 8, 3 + dayOffset, 0, 0, 0) - 330 * 60000 + mins * 60000,
  );

  const OFFERS = [
    { label: 'wide open', startAt: new Date('2020-01-01'), endAt: new Date('2040-01-01') },
    { label: 'ended', startAt: new Date('2020-01-01'), endAt: new Date('2020-02-01') },
    { label: 'not started', startAt: new Date('2039-01-01'), endAt: new Date('2040-01-01') },
    { label: 'empty window', startAt: new Date('2020-01-01'), endAt: new Date('2040-01-01'), dailyWindow: { start: 600, end: 600 } },
    { label: 'lunch window', startAt: new Date('2020-01-01'), endAt: new Date('2040-01-01'), dailyWindow: { start: 720, end: 900 } },
    { label: 'all day', startAt: new Date('2020-01-01'), endAt: new Date('2040-01-01'), dailyWindow: { start: 0, end: 1440 } },
    { label: 'overnight', startAt: new Date('2020-01-01'), endAt: new Date('2040-01-01'), dailyWindow: { start: 1320, end: 120 } },
    { label: 'weekdays only', startAt: new Date('2020-01-01'), endAt: new Date('2040-01-01'), days: [1, 2, 3, 4, 5] },
    { label: 'no day restriction', startAt: new Date('2020-01-01'), endAt: new Date('2040-01-01'), days: [] },
  ];

  // Every window boundary in the fixtures above, and the minute either side of it, plus
  // a coarse sweep so nothing in between is left unvisited.
  const MINUTES = [...new Set([
    0, 1, 119, 120, 121, 599, 600, 601, 719, 720, 721, 899, 900, 901,
    1319, 1320, 1321, 1438, 1439,
    ...Array.from({ length: Math.ceil(1440 / 7) }, (_, i) => i * 7),
  ])].filter((m) => m < 1440);

  test('same verdict, offer for offer, minute for minute, day for day', async () => {
    const { isOfferLiveNow: hubRule } = await import('../src/hub/offerTiming.js');
    const { isOfferLiveNow: cloudRule } = await import('../../server/src/services/offerTiming.js');

    let compared = 0;
    for (let day = 0; day < 7; day += 1) {
      for (const mins of MINUTES) {
        const now = istAt(mins, day);
        for (const offer of OFFERS) {
          assert.equal(
            hubRule(offer, now), cloudRule(offer, now),
            `the two copies disagree on "${offer.label}" at IST minute ${mins}, day +${day}`,
          );
          compared += 1;
        }
      }
    }
    assert.ok(compared > 5000, `sanity: the sweep must actually run (compared ${compared})`);
  });
});
