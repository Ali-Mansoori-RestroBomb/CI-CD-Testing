// print-agent-desktop/test/hubOrderList.test.js
//
// The Orders page had no data source on the hub, so `/restaurants/:rid/orders` hit the
// 503 catch-all and the page could not load during an outage. Two consequences, the
// second worse than the first:
//
//   - staff could not see what had been punched. The spot map shows only OPEN tables,
//     so a settled counter sale was invisible.
//   - `KotReprintMenu` lives on that page, and it is the ONLY manual way to re-print a
//     kitchen ticket. With no auto-print fallback reachable, one failed print meant a
//     lost order rather than a re-pressed button.
//
// Shape is checked against the CLOUD controller, not invented: order.controller.js's
// list handler sends `{ orders, total }`. OrdersPage tolerates a bare array too, and
// this branch has twice been bitten by leaning on a consumer's tolerance instead of
// matching the cloud — so the parity is asserted.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { startHubServer } from '../src/hub/server.js';

const PASSWORD = 'shift-pass';
const T1 = 't-1';
const SESSION = 'sess-1';

const SNAPSHOT = {
  version: 'orders-1',
  restaurant: { name: 'Jalaram', settings: { timezone: 'Asia/Kolkata' } },
  categories: ['South Indian'],
  menuItems: [
    { _id: 'm-dosa', name: 'Masala Dosa', category: 'South Indian', price: 120, isAvailable: true },
    { _id: 'm-coffee', name: 'Filter Coffee', category: 'South Indian', price: 60, isAvailable: true },
  ],
  tables: [{ _id: T1, tableNumber: 1, label: 'T1', isAc: true, capacity: 4, tableType: 'dine_in' }],
  staff: [{
    id: 's1', restaurantId: 'r1', name: 'Captain', email: 'c@x.com', role: 'captain',
    passwordHash: bcrypt.hashSync(PASSWORD, 8),
  }],
  openSessions: [{ _id: SESSION, tableId: T1, startedAt: '2026-09-04T10:00:00.000Z', mergedTableIds: [] }],
  openOrders: [{
    _id: 'o-before', orderNumber: 'ORD-0101', status: 'preparing', sessionId: SESSION,
    tableId: T1, total: 240, createdAt: '2026-09-04T10:05:00.000Z',
    items: [{ menuItemId: 'm-dosa', name: 'Masala Dosa', quantity: 2, price: 120 }],
  }],
  offers: [],
};

let dir, hub, base, cookie;
const get = (p) => fetch(`${base}/api/v1${p}`, { headers: { cookie } });

const punch = (clientOpId, items, at) => fetch(`${base}/api/v1/hub/ops`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', cookie },
  body: JSON.stringify({
    clientOpId, opType: 'create_order', deviceId: 'captain-tab', clientTs: at,
    payload: { orderType: 'dine_in', tableId: T1, items },
  }),
});

describe('the hub serves the Orders page', () => {
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-huborders-'));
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

  test('answers at all — a 503 here is why the Orders page could not load', async () => {
    const r = await get('/restaurants/r1/orders');
    assert.equal(r.status, 200);
  });

  test('the response shape matches the cloud list handler exactly', async () => {
    const body = await (await get('/restaurants/r1/orders')).json();
    assert.deepEqual(Object.keys(body).sort(), ['orders', 'total']);
    assert.ok(Array.isArray(body.orders), '`orders` is an array, as order.controller.js sends');
    assert.equal(typeof body.total, 'number');
  });

  test('shows the pre-outage order the snapshot carried', async () => {
    const { orders } = await (await get('/restaurants/r1/orders')).json();
    const before = orders.find((o) => o.orderNumber === 'ORD-0101');
    assert.ok(before, 'an order open when the line dropped must still be listed');
    assert.equal(before.total, 240);
  });

  test('shows a punch taken ON the hub, with its dish name and reference', async () => {
    // The reason the page matters: without this row a staffer cannot find the order
    // to re-print its KOT, which is the only manual fallback the hub has.
    await punch('op-a', [{ menuItemId: 'm-coffee', quantity: 2, price: 60 }], '2026-09-04T10:30:00.000Z');
    const { orders, total } = await (await get('/restaurants/r1/orders')).json();

    const punched = orders.find((o) => o._id === 'hub-op-a');
    assert.ok(punched, 'a hub punch must appear in the list');
    // Name resolved from the snapshot menu — the payload carries only menuItemId, and
    // a row reading "×2" with no dish is unusable for a reprint.
    assert.equal(punched.items[0].name, 'Filter Coffee');
    assert.ok(punched.offline?.ref, 'the hub assigns the reference the slip shows');
    assert.equal(total, orders.length, 'total must agree with the rows, or the pager lies');
  });

  test('newest first — the freshest punch is the one being looked for', async () => {
    await punch('op-b', [{ menuItemId: 'm-dosa', quantity: 1, price: 120 }], '2026-09-04T11:00:00.000Z');
    const { orders } = await (await get('/restaurants/r1/orders')).json();
    const times = orders.map((o) => new Date(o.createdAt).getTime());
    assert.deepEqual(times, [...times].sort((a, b) => b - a), 'orders must be newest-first');
  });

  test('a cancelled punch stays visible, marked cancelled', async () => {
    // It happened, and the counter has to be able to see that it happened. The cloud
    // lists cancelled orders too.
    await fetch(`${base}/api/v1/hub/ops`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        clientOpId: 'op-cancel', opType: 'cancel', targetOrderId: 'hub-op-b',
        deviceId: 'captain-tab', clientTs: '2026-09-04T11:05:00.000Z', payload: {},
      }),
    });
    const { orders } = await (await get('/restaurants/r1/orders')).json();
    const cancelled = orders.find((o) => o._id === 'hub-op-b');
    assert.ok(cancelled, 'a cancelled punch must not vanish from the list');
    assert.equal(cancelled.status, 'cancelled');
  });

  test('requires a session, like every other hub read', async () => {
    const r = await fetch(`${base}/api/v1/restaurants/r1/orders`);
    assert.equal(r.status, 401, 'an unauthenticated device must not read the day\'s orders');
  });
});
