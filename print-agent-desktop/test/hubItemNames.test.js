// print-agent-desktop/test/hubItemNames.test.js
//
// C3 of the whole-plan final review: a hub KDS ticket and a hub-printed KOT had no
// dish names on them. `×2 ` and `2 x ` — a blank where the food should be.
//
// The punch payload carries no `name`, deliberately and by documented design:
// client/src/services/offlineOrders.js says so in as many words ("the server stamps
// `name` from the menu when it saves"), and both existing offline surfaces compensate
// with the same one-liner (`it.name || nameById[...] || 'Item'`). The hub's own order
// builder spread `{ ...payload }` and resolved nothing, so the name was simply absent.
//
// Nothing here hardcodes a name into a payload. Every fixture punch carries exactly what
// the three real producers send — `menuItemId`, `quantity`, `price` — and the expected
// name comes from the snapshot's menu, which is the whole point.

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { io as ioClient } from 'socket.io-client';
import { startHubServer } from '../src/hub/server.js';
import { opToOrder } from '../src/hub/ops.js';

const PASSWORD = 'shift-pass';
const MENU = [
  { _id: 'm-dosa', name: 'Masala Dosa', category: 'South Indian', price: 120, isAvailable: true },
  { _id: 'm-coffee', name: 'Filter Coffee', category: 'Beverages', price: 60, isAvailable: true },
];

/** Exactly what QsrPosPage.jsx and spotmap/ItemGridCart.jsx put on the wire — no name. */
const punchPayload = () => ({
  orderType: 'counter',
  items: [
    { menuItemId: 'm-dosa', quantity: 2, price: 120 },
    { menuItemId: 'm-coffee', quantity: 1, price: 60 },
  ],
});

describe('opToOrder resolves dish names from the menu the hub already holds', () => {
  const entry = {
    clientOpId: 'c1', seq: 1, opType: 'create_order', ref: 'A-1', deviceId: 'd1',
    clientTs: '2026-09-03T10:00:00.000Z', receivedAt: '2026-09-03T10:00:00.100Z',
    payload: punchPayload(),
  };

  test('a payload with only menuItemId/quantity/price comes out with real dish names', () => {
    const order = opToOrder(entry, MENU);
    assert.deepEqual(order.items.map((i) => i.name), ['Masala Dosa', 'Filter Coffee']);
  });

  test('an item the menu does not know falls back to "Item", never to blank', () => {
    const order = opToOrder({ ...entry, payload: { items: [{ menuItemId: 'gone', quantity: 1, price: 10 }] } }, MENU);
    assert.equal(order.items[0].name, 'Item');
  });

  test('a name the payload DOES carry wins — the same precedence the two existing surfaces use', () => {
    // `it.name || nameById[...] || 'Item'` — offlineOrders.js's opItems and
    // useSpotMapData.js:26. An open item (no menuItemId, a typed name) must survive.
    const order = opToOrder({ ...entry, payload: { items: [{ name: 'Open item', quantity: 1, price: 99 }] } }, MENU);
    assert.equal(order.items[0].name, 'Open item');
  });

  test('no menu at all is not a crash — the hub still hands the screen an order', () => {
    const order = opToOrder(entry);
    assert.equal(order.items.length, 2);
    assert.equal(order.items[0].name, 'Item');
  });

  test('an op with no items is untouched — settle and cancel carry no item list', () => {
    const order = opToOrder({ ...entry, opType: 'settle', payload: {} }, MENU);
    assert.equal(order.items, undefined);
  });

  test('the order keeps the exact key set it had — this is name resolution, not a reshape', () => {
    const order = opToOrder(entry, MENU);
    assert.deepEqual(
      Object.keys(order).sort(),
      ['_hubPending', '_id', 'createdAt', 'items', 'offline', 'orderType', 'status'].sort(),
    );
    assert.deepEqual(Object.keys(order.items[0]).sort(), ['menuItemId', 'name', 'price', 'quantity']);
  });
});

describe('the kitchen screen is told the dish, not a blank', () => {
  let dir, hub, base, cookie;

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubnames-'));
    fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'VERSION'), 'v1');
    fs.writeFileSync(path.join(dir, 'files', 'index.html'), '<html><head></head><body>POS</body></html>');
    fs.writeFileSync(path.join(dir, 'snapshot.json'), JSON.stringify({
      version: 'names-1',
      restaurant: { name: 'Cafe', settings: { timezone: 'Asia/Kolkata' } },
      categories: ['South Indian', 'Beverages'],
      menuItems: MENU,
      tables: [],
      staff: [{
        id: 's1', restaurantId: 'r1', name: 'Cashier', email: 'c@x.com', role: 'cashier',
        passwordHash: bcrypt.hashSync(PASSWORD, 8),
      }],
    }));
    hub = await startHubServer({ port: 0, bundleDir: dir, snapshotDir: dir, info: () => ({}) });
    base = `http://127.0.0.1:${hub.port}`;
    const r = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'c@x.com', password: PASSWORD }),
    });
    cookie = r.headers.get('set-cookie');
  });
  after(async () => { await hub?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  test('the order:new a captain’s punch fans out carries the dish names', async () => {
    const socket = ioClient(base, { extraHeaders: { cookie }, transports: ['websocket'] });
    await new Promise((r) => socket.on('connect', r));
    const seen = new Promise((resolve) => socket.on('order:new', resolve));
    await fetch(`${base}/api/v1/hub/ops`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        clientOpId: 'n1', opType: 'create_order', ref: null, deviceId: 'kitchen-test-device',
        clientTs: new Date().toISOString(), payload: punchPayload(),
      }),
    });
    const order = await Promise.race([
      seen,
      new Promise((_r, rej) => setTimeout(() => rej(new Error('no order:new within 2s')), 2000)),
    ]);
    socket.close();
    assert.deepEqual(order.items.map((i) => i.name), ['Masala Dosa', 'Filter Coffee'],
      'KitchenDisplay renders `×{quantity} {name}` — an undefined name is a blank ticket');
  });
});
