// print-agent-desktop/test/hubApi.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { startHubServer } from '../src/hub/server.js';

let dir, hub, base;
const PASSWORD = 'shift-password';

describe('hub api', () => {
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubapi-'));
    fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'VERSION'), 'v1');
    fs.writeFileSync(path.join(dir, 'files', 'index.html'), '<html><head></head><body>POS</body></html>');
    fs.writeFileSync(path.join(dir, 'snapshot.json'), JSON.stringify({
      version: 'snap1',
      restaurant: { name: 'Test Cafe', settings: { printerType: 'agent' } },
      categories: ['Coffee'],
      menuItems: [{ _id: 'm1', name: 'Flat White', category: 'Coffee', price: 180, isAvailable: true }],
      tables: [{ _id: 't1', name: 'T1', number: 1 }],
      staff: [{ id: 's1', name: 'Cashier', email: 'c@x.com', role: 'cashier', passwordHash: bcrypt.hashSync(PASSWORD, 8) }],
    }));
    hub = await startHubServer({ port: 0, bundleDir: dir, snapshotDir: dir, info: () => ({}) });
    base = `http://127.0.0.1:${hub.port}`;
  });
  after(async () => { await hub?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  const login = async () => {
    const res = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'c@x.com', password: PASSWORD }),
    });
    return { res, cookie: res.headers.get('set-cookie'), body: await res.json() };
  };

  test('login returns the same shape the cloud does', async () => {
    const { res, body, cookie } = await login();
    assert.equal(res.status, 200);
    assert.equal(body.user.role, 'cashier');
    assert.equal(body.user.passwordHash, undefined);
    assert.match(cookie, /HttpOnly/i, 'the session cookie must not be readable from JS');
  });

  test('a wrong password is 401 with the standard error shape', async () => {
    const res = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'c@x.com', password: 'nope' }),
    });
    assert.equal(res.status, 401);
    assert.ok((await res.json()).error);
  });

  test('protected reads are 401 without a session', async () => {
    for (const p of ['/api/v1/auth/me', '/api/v1/restaurants/me']) {
      assert.equal((await fetch(`${base}${p}`)).status, 401, `${p} must require a session`);
    }
  });

  test('with a session, the POS gets the shop', async () => {
    const { cookie } = await login();
    const r = await fetch(`${base}/api/v1/restaurants/me`, { headers: { cookie } });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).name, 'Test Cafe');
  });

  test('the menu comes from the snapshot, addressed BOTH ways the client addresses it', async () => {
    const { cookie } = await login();
    // QsrPosPage asks by id; other screens ask by `me`. Both must work. The response
    // is a BARE array, matching menu.controller.js's getOrderItems exactly — not
    // `{ items: [...] }` — because a caller that doesn't shape-check (TakeOrderPage.jsx)
    // calls array methods straight on it.
    for (const rid of ['me', '507f1f77bcf86cd799439011']) {
      const r = await fetch(`${base}/api/v1/restaurants/${rid}/menu/order-items`, { headers: { cookie } });
      const body = await r.json();
      assert.equal(r.status, 200, `/${rid}/menu/order-items must answer`);
      assert.ok(Array.isArray(body), 'menu/order-items must be a bare array, like the cloud');
      assert.equal(body[0].name, 'Flat White');
    }
  });

  test('tables come back as a bare array too, matching table.controller.js exactly', async () => {
    const { cookie } = await login();
    const r = await fetch(`${base}/api/v1/restaurants/me/tables`, { headers: { cookie } });
    const body = await r.json();
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(body), 'tables must be a bare array — TablesPage.jsx calls .find/.filter/.map straight on it');
    assert.equal(body[0].name, 'T1');
  });

  test('order-categories comes back as a bare array too, matching menu.controller.js\'s listCategories exactly', async () => {
    // Without this route, TakeOrderPage.jsx's Promise.all([order-items, order-categories])
    // rejects on the hub's 503 catch-all and the menu never loads at all.
    const { cookie } = await login();
    const r = await fetch(`${base}/api/v1/restaurants/me/menu/order-categories`, { headers: { cookie } });
    const body = await r.json();
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(body), 'order-categories must be a bare array, like the cloud — not { categories: [...] }');
    assert.deepEqual(body, ['Coffee']);
  });

  test('order-categories honours settings.categoryOrder, with an alphabetical fallback for the rest — same rule as the cloud', async () => {
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubapi-catorder-'));
    fs.mkdirSync(path.join(dir2, 'files'), { recursive: true });
    fs.writeFileSync(path.join(dir2, 'VERSION'), 'v1');
    fs.writeFileSync(path.join(dir2, 'files', 'index.html'), '<html><head></head><body>POS</body></html>');
    fs.writeFileSync(path.join(dir2, 'snapshot.json'), JSON.stringify({
      version: 'snap-cat',
      restaurant: { name: 'Cat Cafe', settings: { categoryOrder: ['Desserts', 'Coffee'] } },
      categories: ['Coffee', 'Bakery', 'Desserts'],
      menuItems: [], tables: [],
      staff: [{ id: 's1', name: 'Cashier', email: 'cat@x.com', role: 'cashier', passwordHash: bcrypt.hashSync(PASSWORD, 8) }],
    }));
    const h = await startHubServer({ port: 0, bundleDir: dir2, snapshotDir: dir2, info: () => ({}) });
    try {
      const loginRes = await fetch(`http://127.0.0.1:${h.port}/api/v1/auth/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'cat@x.com', password: PASSWORD }),
      });
      const cookie2 = loginRes.headers.get('set-cookie');
      const r = await fetch(`http://127.0.0.1:${h.port}/api/v1/restaurants/me/menu/order-categories`, { headers: { cookie: cookie2 } });
      const body = await r.json();
      assert.deepEqual(body, ['Desserts', 'Coffee', 'Bakery'], 'saved order first, then the rest alphabetically — orderCategories() exactly');
    } finally { await h.close(); fs.rmSync(dir2, { recursive: true, force: true }); }
  });

  test('an endpoint the hub still does not implement is 503, not 404 and not HTML', async () => {
    const { cookie } = await login();
    const r = await fetch(`${base}/api/v1/restaurants/me/analytics`, { headers: { cookie } });
    assert.equal(r.status, 503);
    assert.match(r.headers.get('content-type'), /application\/json/);
  });

  test('the page is still served — the API mount must not shadow it', async () => {
    assert.match(await (await fetch(`${base}/`)).text(), /POS/);
  });

  test('with no snapshot the hub says so instead of serving an empty shop', async () => {
    const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubapi-bare-'));
    fs.mkdirSync(path.join(bare, 'files'), { recursive: true });
    fs.writeFileSync(path.join(bare, 'VERSION'), 'v1');
    fs.writeFileSync(path.join(bare, 'files', 'index.html'), '<html><head></head><body>POS</body></html>');
    const h = await startHubServer({ port: 0, bundleDir: bare, snapshotDir: bare, info: () => ({}) });
    try {
      const r = await fetch(`http://127.0.0.1:${h.port}/api/v1/auth/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'c@x.com', password: PASSWORD }),
      });
      assert.equal(r.status, 401);
    } finally { await h.close(); fs.rmSync(bare, { recursive: true, force: true }); }
  });

  test('a malformed cookie value fails closed with a clean 401, not a decode crash', async () => {
    // decodeURIComponent throws on a bare "%" — this must be treated as "no cookie",
    // not surfaced as a 500 with a stack trace, on a path that requires no session.
    const r = await fetch(`${base}/api/v1/auth/me`, { headers: { cookie: 'rb_hub_auth=%' } });
    assert.equal(r.status, 401);
    assert.match(r.headers.get('content-type'), /application\/json/);
    const body = await r.json();
    assert.ok(body.error);
  });

  test('a malformed JSON body gets a clean JSON error, not an HTML stack trace', async () => {
    const r = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: '{not-valid-json',
    });
    assert.notEqual(r.status, 200);
    assert.match(r.headers.get('content-type'), /application\/json/, 'must never fall back to Express\'s default HTML error page');
    const body = await r.json();
    assert.ok(body.error);
    assert.doesNotMatch(body.error, /at\s+\S+\s+\(.*:\d+:\d+\)/, 'must not leak a stack trace');
  });

  test('an ambiguous identifier (two staff sharing an email) is rejected, not silently signed in as undefined', async () => {
    const dupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubapi-dup-'));
    fs.mkdirSync(path.join(dupDir, 'files'), { recursive: true });
    fs.writeFileSync(path.join(dupDir, 'VERSION'), 'v1');
    fs.writeFileSync(path.join(dupDir, 'files', 'index.html'), '<html><head></head><body>POS</body></html>');
    fs.writeFileSync(path.join(dupDir, 'snapshot.json'), JSON.stringify({
      version: 'snap1',
      restaurant: { name: 'Dup Cafe' },
      categories: [], menuItems: [], tables: [],
      staff: [
        { id: 's1', name: 'A', email: 'dup@x.com', role: 'cashier', passwordHash: bcrypt.hashSync(PASSWORD, 8) },
        { id: 's2', name: 'B', email: 'dup@x.com', role: 'cashier', passwordHash: bcrypt.hashSync(PASSWORD, 8) },
      ],
    }));
    const h = await startHubServer({ port: 0, bundleDir: dupDir, snapshotDir: dupDir, info: () => ({}) });
    try {
      const r = await fetch(`http://127.0.0.1:${h.port}/api/v1/auth/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'dup@x.com', password: PASSWORD }),
      });
      assert.equal(r.status, 401, 'an ambiguous identifier must never reach the success path');
      assert.equal(r.headers.get('set-cookie'), null, 'must not set a cookie for a non-session');
      const body = await r.json();
      assert.ok(body.error);
      assert.doesNotMatch(body.error, /ambiguous/i, 'must not tell the caller WHY, or that leaks the collision itself');
    } finally { await h.close(); fs.rmSync(dupDir, { recursive: true, force: true }); }
  });
});
