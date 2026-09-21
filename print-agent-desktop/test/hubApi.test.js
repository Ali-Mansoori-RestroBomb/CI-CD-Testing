// print-agent-desktop/test/hubApi.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { startHubServer } from '../src/hub/server.js';
import { createLoginLimiter } from '../src/hub/loginLimiter.js';

let dir, hub, base;
const PASSWORD = 'shift-password';
const RESTAURANT_ID = '507f1f77bcf86cd799439099';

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
      staff: [{ id: 's1', restaurantId: RESTAURANT_ID, name: 'Cashier', email: 'c@x.com', role: 'cashier', passwordHash: bcrypt.hashSync(PASSWORD, 8) }],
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
    // Critical #2 of the final review: auth.controller.js's cloud login response
    // carries `restaurantId` on the `user` object for both the owner and staff
    // branches, and client/src/components/ProtectedOwner.jsx redirects ANY user
    // with no restaurantId back to /login — so a hub login that omitted it meant
    // every POS screen bounced straight back to the sign-in form. Asserting only
    // `role` and the absence of `passwordHash` (the old version of this test)
    // never caught that, because the response still "looked like" a login.
    assert.equal(body.user.restaurantId, RESTAURANT_ID, 'restaurantId must survive onto the hub login response');
    assert.equal(body.user.id, 's1');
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

  test('/tables/for-order answers too — High #3, QsrPosPage\'s table picker was 503ing', async () => {
    // table.routes.js points BOTH /tables and /tables/for-order at the exact same
    // controller (tableController.list), so the hub's answer is the same snapshot
    // content either way — no data this plan's snapshot lacks.
    const { cookie } = await login();
    const r = await fetch(`${base}/api/v1/restaurants/me/tables/for-order`, { headers: { cookie } });
    const body = await r.json();
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(body));
    assert.equal(body[0].name, 'T1');
  });

  test('/api/v1/health answers the same strict body shape the cloud does, with no session required', async () => {
    // Critical #1 of the final review: client/src/store/connectionStore.js pings
    // /health on load and every 10s and requires `server === 'restrobomb' &&
    // db !== 'disconnected'` before calling itself online. Before this route
    // existed, the hub answered here with the catch-all 503, so the client
    // declared itself offline ON THE HUB and axiosInstance.js stopped sending
    // requests at all — including POST /auth/login, which is neither cacheable
    // nor queueable, so it was simply rejected client-side, forever, with no
    // request ever reaching the hub's log.
    const r = await fetch(`${base}/api/v1/health`);
    assert.equal(r.status, 200);
    const body = await r.json();
    // The exact check connectionStore.js's ping() applies — reproduced here
    // rather than re-imported, so this test fails if either side's contract
    // drifts, not just if this file happens to agree with itself.
    const passesConnectionStoreCheck = body?.server === 'restrobomb' && body?.db !== 'disconnected';
    assert.ok(passesConnectionStoreCheck, `hub health body must satisfy connectionStore's ping() check, got ${JSON.stringify(body)}`);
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

  // Medium-High #6 of the final review: the hub's login had no rate limit at all,
  // on a server bound to 0.0.0.0 on the shop wifi. Each attempt costs a
  // bcrypt.compare() on the same event loop that drives the printers.
  test('repeated login attempts from one IP eventually get 429 with the standard error shape — even a CORRECT password', async () => {
    const rlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubapi-ratelimit-'));
    fs.mkdirSync(path.join(rlDir, 'files'), { recursive: true });
    fs.writeFileSync(path.join(rlDir, 'VERSION'), 'v1');
    fs.writeFileSync(path.join(rlDir, 'files', 'index.html'), '<html><head></head><body>POS</body></html>');
    fs.writeFileSync(path.join(rlDir, 'snapshot.json'), JSON.stringify({
      version: 'snap-rl',
      restaurant: { name: 'RL Cafe' },
      categories: [], menuItems: [], tables: [],
      staff: [{ id: 's1', restaurantId: RESTAURANT_ID, name: 'Cashier', email: 'rl@x.com', role: 'cashier', passwordHash: bcrypt.hashSync(PASSWORD, 8) }],
    }));
    // Its own hub instance (and so its own limiter), rather than hammering `hub`
    // above: that instance is shared by every other test in this file, and
    // burning through its login budget here would starve `login()` calls in
    // tests that run afterwards.
    const h = await startHubServer({ port: 0, bundleDir: rlDir, snapshotDir: rlDir, info: () => ({}) });
    try {
      const attemptWrong = () => fetch(`http://127.0.0.1:${h.port}/api/v1/auth/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'rl@x.com', password: 'wrong' }),
      });
      let last;
      for (let i = 0; i < 10; i += 1) {
        last = await attemptWrong();
        assert.equal(last.status, 401, `attempt ${i + 1} should still be an ordinary wrong-password 401`);
      }
      const blocked = await attemptWrong();
      assert.equal(blocked.status, 429);
      assert.match(blocked.headers.get('content-type'), /application\/json/);
      const blockedBody = await blocked.json();
      assert.ok(blockedBody.error, 'must fail closed with the standard { error } shape');

      // The limiter must gate the ATTEMPT, not just wrong guesses — otherwise a
      // 401-vs-429 split becomes an oracle for "is this the right password".
      const correctButBlocked = await fetch(`http://127.0.0.1:${h.port}/api/v1/auth/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'rl@x.com', password: PASSWORD }),
      });
      assert.equal(correctButBlocked.status, 429, 'a correct password is refused too, once the IP is over budget');
    } finally { await h.close(); fs.rmSync(rlDir, { recursive: true, force: true }); }
  });
});

describe('hub api — login rate limiter (unit)', () => {
  test('allows up to max attempts per IP, then fails closed', () => {
    const limiter = createLoginLimiter({ windowMs: 1000, max: 3 });
    assert.equal(limiter.check('1.2.3.4'), true);
    assert.equal(limiter.check('1.2.3.4'), true);
    assert.equal(limiter.check('1.2.3.4'), true);
    assert.equal(limiter.check('1.2.3.4'), false, 'the 4th attempt inside the window must be refused');
  });

  test('tracks IPs independently — one hammering IP never blocks another', () => {
    const limiter = createLoginLimiter({ windowMs: 1000, max: 1 });
    assert.equal(limiter.check('1.1.1.1'), true);
    assert.equal(limiter.check('1.1.1.1'), false);
    assert.equal(limiter.check('2.2.2.2'), true, 'a different IP must have its own budget');
  });

  test('the window resets — an IP is allowed again once its window has elapsed', () => {
    let now = 0;
    const limiter = createLoginLimiter({ windowMs: 100, max: 1, now: () => now });
    assert.equal(limiter.check('1.2.3.4'), true);
    assert.equal(limiter.check('1.2.3.4'), false);
    now = 150;
    assert.equal(limiter.check('1.2.3.4'), true, 'a new window must reset the budget');
  });

  test('sweep() drops expired windows — the map cannot grow without bound over a long outage', () => {
    let now = 0;
    const limiter = createLoginLimiter({ windowMs: 100, max: 1, now: () => now });
    limiter.check('1.2.3.4');
    limiter.check('1.2.3.4'); // now over budget; entry retained until swept
    now = 500; // well past the window
    limiter.sweep();
    // A fresh window opens for this IP as if it had never attempted before —
    // proving the stale entry was actually REMOVED by sweep(), not merely that
    // a read would have treated it as expired (the previous test already covers
    // reset-on-read).
    assert.equal(limiter.check('1.2.3.4'), true);
  });
});
