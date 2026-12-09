// print-agent-desktop/test/hubSessionBill.test.js
//
// `GET /tables/:id/bill` hit the hub's 503 catch-all, so `SettleSheet` self-populated
// with nothing and a captain settling a DINE-IN table during an outage saw no total at
// all — they could not close the table. Counter and takeaway settles were never
// affected: those pass their bill as a prop and never fetch.
//
// The money here is the CLOUD'S OWN `computeSessionBill`, imported rather than
// reimplemented. So the assertions below are hand-computed against the documented
// arithmetic, NOT read back from the same function — a test that asked the
// implementation what it produced would agree with any answer, including a wrong one.
//
//   2 x 120 = 240 taxable, GST 5%
//     tax 12 (cgst 6 + sgst 6), grand 252
//   ...with a "10% up to 20" preset
//     10% of 240 = 24, capped at 20 -> taxable 220, tax 11 (5.5 + 5.5), grand 231
//
// That second case is also the regression guard for the snapshot select: it used to
// carry `manualDiscount.amount` ALONE, which made computeSessionBill miss the
// type/value/maxAmount and fall through to the persisted amount — so a percentage
// preset would have billed differently offline than online.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { startHubServer } from '../src/hub/server.js';

const PASSWORD = 'shift-pass';
const T_OPEN = 't-open';     // a session open since before the outage
const T_FREE = 't-free';     // nothing on it
const SESSION = 'sess-1';

const baseSnapshot = (manualDiscount = null) => ({
  version: 'bill-1',
  restaurant: { name: 'Jalaram', settings: { timezone: 'Asia/Kolkata', gstRatePercent: 5 } },
  categories: ['South Indian'],
  menuItems: [
    { _id: 'm-dosa', name: 'Masala Dosa', category: 'South Indian', price: 120, isAvailable: true },
  ],
  tables: [
    { _id: T_OPEN, tableNumber: 7, label: 'T7', isAc: true, capacity: 4, tableType: 'dine_in' },
    { _id: T_FREE, tableNumber: 8, label: 'T8', isAc: false, capacity: 2, tableType: 'dine_in' },
  ],
  staff: [{
    id: 's1', restaurantId: 'r1', name: 'Captain', email: 'c@x.com', role: 'captain',
    passwordHash: bcrypt.hashSync(PASSWORD, 8),
  }],
  openSessions: [{
    _id: SESSION, tableId: T_OPEN, startedAt: '2026-09-04T10:00:00.000Z', mergedTableIds: [],
    customerName: 'Riya', customerPhone: '9876543210',
    ...(manualDiscount ? { manualDiscount } : {}),
  }],
  openOrders: [{
    _id: 'o-1', orderNumber: 'ORD-0101', status: 'preparing', sessionId: SESSION,
    tableId: T_OPEN, orderType: 'dine_in', customerName: 'Riya',
    subtotal: 240, total: 240, createdAt: '2026-09-04T10:05:00.000Z',
    items: [{ menuItemId: 'm-dosa', name: 'Masala Dosa', quantity: 2, price: 120 }],
  }],
  offers: [],
});

let dir, hub, base, cookie;
const get = (p) => fetch(`${base}/api/v1${p}`, { headers: { cookie } });

async function boot(snapshot) {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubbill-'));
  fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'VERSION'), 'v1');
  fs.writeFileSync(path.join(dir, 'files', 'index.html'), '<html><head></head><body>POS</body></html>');
  fs.writeFileSync(path.join(dir, 'snapshot.json'), JSON.stringify(snapshot));
  hub = await startHubServer({ port: 0, bundleDir: dir, snapshotDir: dir, info: () => ({}) });
  base = `http://127.0.0.1:${hub.port}`;
  const r = await fetch(`${base}/api/v1/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'c@x.com', password: PASSWORD }),
  });
  cookie = r.headers.get('set-cookie');
}
const shutdown = async () => { await hub?.close(); fs.rmSync(dir, { recursive: true, force: true }); };

describe('the hub serves a dine-in table bill', () => {
  before(() => boot(baseSnapshot()));
  after(shutdown);

  test('answers at all — a 503 here is why a table could not be settled offline', async () => {
    const r = await get(`/restaurants/r1/tables/${T_OPEN}/bill`);
    assert.equal(r.status, 200);
  });

  test('the payload shape is getTableBill\'s, key for key', async () => {
    const body = await (await get(`/restaurants/r1/tables/${T_OPEN}/bill`)).json();
    assert.deepEqual(Object.keys(body).sort(), [
      'billBreakdown', 'customerName', 'customerPhone', 'grandTotal', 'gstBreakdown',
      'loyalty', 'manualDiscount', 'orderCustomerHint', 'orders', 'sessionId',
      'subtotalSum', 'tableId', 'tableNumber', 'totalSum',
    ]);
  });

  test('the totals are the cloud\'s arithmetic — 240 + 5% = 252', async () => {
    const b = await (await get(`/restaurants/r1/tables/${T_OPEN}/bill`)).json();
    assert.equal(b.subtotalSum, 240);
    assert.equal(b.totalSum, 240);
    assert.equal(b.grandTotal, 252, '240 taxable + 12 GST');
    assert.equal(b.gstBreakdown.taxableValue, 240);
    assert.equal(b.gstBreakdown.cgstAmount, 6, 'half of 5% on 240');
    assert.equal(b.gstBreakdown.sgstAmount, 6);
    assert.equal(b.gstBreakdown.totalTax, 12);
  });

  test('carries the guest the session was opened for', async () => {
    const b = await (await get(`/restaurants/r1/tables/${T_OPEN}/bill`)).json();
    assert.equal(b.customerName, 'Riya');
    assert.equal(b.customerPhone, '9876543210');
    assert.equal(b.sessionId, SESSION);
  });

  test('a table with nothing on it gets the noSession short form, not a 404', async () => {
    const b = await (await get(`/restaurants/r1/tables/${T_FREE}/bill`)).json();
    assert.equal(b.noSession, true);
    assert.deepEqual(b.orders, []);
    assert.equal(b.totalSum, 0);
  });

  test('an unknown table is a 404, as the cloud answers', async () => {
    const r = await get('/restaurants/r1/tables/t-nope/bill');
    assert.equal(r.status, 404);
  });

  test('requires a session, like every other hub read', async () => {
    const r = await fetch(`${base}/api/v1/restaurants/r1/tables/${T_OPEN}/bill`);
    assert.equal(r.status, 401);
  });

  test('a round punched ON the hub joins the bill it belongs to', async () => {
    await fetch(`${base}/api/v1/hub/ops`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        clientOpId: 'op-round', opType: 'create_order', deviceId: 'captain-tab',
        clientTs: '2026-09-04T10:40:00.000Z',
        payload: {
          orderType: 'dine_in', tableId: T_OPEN, subtotal: 120, total: 120,
          items: [{ menuItemId: 'm-dosa', quantity: 1, price: 120 }],
        },
      }),
    });

    const b = await (await get(`/restaurants/r1/tables/${T_OPEN}/bill`)).json();
    assert.equal(b.orders.length, 2, 'the pre-outage round and the one punched on the hub');
    assert.equal(b.subtotalSum, 360, '240 + 120');
    // 360 taxable, 5% = 18, grand 378.
    assert.equal(b.grandTotal, 378);
    // And the dish name is resolved, so the printed bill is not a row of blanks.
    const punched = b.orders.find((o) => o._id === 'hub-op-round');
    assert.equal(punched.items[0].name, 'Masala Dosa');
  });
});

describe('a percentage discount preset bills the same offline as online', () => {
  // The snapshot used to carry `manualDiscount.amount` alone. computeSessionBill reads
  // type/value/maxAmount FIRST and only falls back to `amount`, so the narrow select
  // sent every preset down the fallback: this fixture would have discounted 999 (capped
  // to the subtotal) instead of 20, and the customer would have been charged nothing.
  before(() => boot(baseSnapshot({
    type: 'percentage', value: 10, maxAmount: 20, amount: 999, name: 'Regular',
  })));
  after(shutdown);

  test('10% of 240 capped at 20 → taxable 220, grand 231', async () => {
    const b = await (await get(`/restaurants/r1/tables/${T_OPEN}/bill`)).json();
    assert.equal(b.billBreakdown.manualDiscountAmount, 20, 'the cap applies, not the persisted amount');
    assert.equal(b.gstBreakdown.taxableValue, 220);
    assert.equal(b.gstBreakdown.totalTax, 11);
    assert.equal(b.grandTotal, 231);
  });

  test('the discount travels to the screen so the captain can see it applied', async () => {
    const b = await (await get(`/restaurants/r1/tables/${T_OPEN}/bill`)).json();
    assert.equal(b.manualDiscount.type, 'percentage');
    assert.equal(b.manualDiscount.value, 10);
  });
});
