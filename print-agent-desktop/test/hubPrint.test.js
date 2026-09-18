// print-agent-desktop/test/hubPrint.test.js
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { startHubServer } from '../src/hub/server.js';

let dir, hub, base, cookie, printed;
const PASSWORD = 'p';

/**
 * The base roster carries one 'cashier' — the single most common case this
 * feature has: a cashier is the primary person standing at a counter till, and
 * `requirePosPunch` (server/src/middleware/auth.middleware.js:163) — the gate
 * this hub's write route mirrors (see WRITE_ROLES in ops.js) — admits cashier
 * for exactly that reason. So the happy-path tests exercise a write that SHOULD
 * succeed. `extraStaff` adds rows for the authorisation tests further down.
 */
function writeSnapshot(dir, extraStaff = []) {
  fs.writeFileSync(path.join(dir, 'snapshot.json'), JSON.stringify({
    version: 's1', restaurant: {}, categories: [], menuItems: [], tables: [],
    staff: [
      { id: 's1', restaurantId: 'r1', name: 'Cashier', email: 'c@x.com', role: 'cashier', passwordHash: bcrypt.hashSync(PASSWORD, 8) },
      ...extraStaff,
    ],
  }));
}

describe('hub print', () => {
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubprint-'));
    fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'VERSION'), 'v1');
    fs.writeFileSync(path.join(dir, 'files', 'index.html'), '<html><head></head><body>x</body></html>');
    writeSnapshot(dir);
    printed = [];
    hub = await startHubServer({
      port: 0, bundleDir: dir, snapshotDir: dir, info: () => ({}),
      routeAndPrintImpl: async (job) => { printed.push(job); return { printerKey: job.printerKey, requestedKey: job.printerKey, rerouted: false }; },
    });
    base = `http://127.0.0.1:${hub.port}`;
    const r = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'c@x.com', password: PASSWORD }),
    });
    cookie = r.headers.get('set-cookie');
  });
  after(async () => { await hub?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  const print = (body, c = cookie) => fetch(`${base}/api/v1/hub/print`, {
    method: 'POST', headers: { 'content-type': 'application/json', cookie: c || '' }, body: JSON.stringify(body),
  });

  test('printing requires a session', async () => {
    assert.equal((await print({ printerKey: 'kot', escposBytes: 'AAA=' }, '')).status, 401);
  });

  test('bytes reach the printer router', async () => {
    const r = await print({ printerKey: 'kot', escposBytes: Buffer.from('hello').toString('base64'), type: 'kot' });
    assert.equal(r.status, 200);
    assert.equal(printed.at(-1).printerKey, 'kot');
    assert.equal(Buffer.from(printed.at(-1).escposBytes).toString(), 'hello');
  });

  test('a missing printerKey is refused with the standard error shape', async () => {
    const r = await print({ escposBytes: 'AAA=' });
    assert.equal(r.status, 400);
    assert.ok((await r.json()).error);
  });

  test('a printer failure answers an error, it does not crash the hub', async () => {
    const failing = await startHubServer({
      port: 0, bundleDir: dir, snapshotDir: dir, info: () => ({}),
      routeAndPrintImpl: async () => { throw new Error('printer offline'); },
    });
    try {
      const login = await fetch(`http://127.0.0.1:${failing.port}/api/v1/auth/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'c@x.com', password: PASSWORD }),
      });
      const r = await fetch(`http://127.0.0.1:${failing.port}/api/v1/hub/print`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: login.headers.get('set-cookie') },
        body: JSON.stringify({ printerKey: 'kot', escposBytes: 'AAA=' }),
      });
      assert.equal(r.status, 502);
      assert.ok((await r.json()).error);
    } finally { await failing.close(); }
  });

  // --- Authorisation on the write route (batch addendum a) — same gate as /hub/ops,
  // proven wired here too, not merely described. A middleware bug on one route would
  // not be caught by only testing the other.
  describe('write authorisation', () => {
    test('a role the cloud refuses for punching (kitchen) is refused here too', async () => {
      // kitchen, not cashier — requirePosPunch (auth.middleware.js:163), the gate
      // this route mirrors, DOES admit cashier (the happy-path tests above already
      // exercise that), but excludes kitchen.
      writeSnapshot(dir, [{ id: 's-kitchen', restaurantId: 'r1', name: 'Kitchen', email: 'kitchen@x.com', role: 'kitchen', passwordHash: bcrypt.hashSync(PASSWORD, 8) }]);
      const loginRes = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'kitchen@x.com', password: PASSWORD }),
      });
      const kitchenCookie = loginRes.headers.get('set-cookie');
      assert.ok(kitchenCookie);
      const r = await print({ printerKey: 'kot', escposBytes: 'AAA=' }, kitchenCookie);
      assert.equal(r.status, 403);
      assert.ok((await r.json()).error);
      writeSnapshot(dir);
    });

    test('a custom role is refused outright, not read as undefined-permissions-and-allowed', async () => {
      writeSnapshot(dir, [{ id: 's-custom', restaurantId: 'r1', name: 'Custom Staff', email: 'custom@x.com', role: 'custom', customRoleId: 'role-1', passwordHash: bcrypt.hashSync(PASSWORD, 8) }]);
      const loginRes = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'custom@x.com', password: PASSWORD }),
      });
      const customCookie = loginRes.headers.get('set-cookie');
      assert.ok(customCookie);
      const r = await print({ printerKey: 'kot', escposBytes: 'AAA=' }, customCookie);
      assert.equal(r.status, 403);
      assert.match((await r.json()).error, /custom/i);
      writeSnapshot(dir);
    });

    test('a role with restricted module permissions is refused — proven wired on /hub/print too', async () => {
      writeSnapshot(dir, [{
        id: 's-restricted', restaurantId: 'r1', name: 'Restricted Manager', email: 'restricted@x.com',
        role: 'manager', permissions: ['inventory'], passwordHash: bcrypt.hashSync(PASSWORD, 8),
      }]);
      const loginRes = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'restricted@x.com', password: PASSWORD }),
      });
      const restrictedCookie = loginRes.headers.get('set-cookie');
      assert.ok(restrictedCookie);
      const r = await print({ printerKey: 'kot', escposBytes: 'AAA=' }, restrictedCookie);
      assert.equal(r.status, 403);
      assert.match((await r.json()).error, /permission/i);
      writeSnapshot(dir);
    });

    test('a CustomRole preset is refused too — proven wired on /hub/print', async () => {
      writeSnapshot(dir, [{
        id: 's-preset', restaurantId: 'r1', name: 'Preset Manager', email: 'preset@x.com',
        role: 'manager', permissions: undefined, customRoleId: 'preset-1',
        passwordHash: bcrypt.hashSync(PASSWORD, 8),
      }]);
      const loginRes = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'preset@x.com', password: PASSWORD }),
      });
      const presetCookie = loginRes.headers.get('set-cookie');
      assert.ok(presetCookie);
      const r = await print({ printerKey: 'kot', escposBytes: 'AAA=' }, presetCookie);
      assert.equal(r.status, 403);
      assert.match((await r.json()).error, /custom/i);
      writeSnapshot(dir);
    });

    test('a session outlives a deleted snapshot (hub demoted mid-shift) — refused, not honoured until its 12h TTL', async () => {
      const loginRes = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'c@x.com', password: PASSWORD }),
      });
      const staleCookie = loginRes.headers.get('set-cookie');
      assert.equal((await print({ printerKey: 'kot', escposBytes: 'AAA=' }, staleCookie)).status, 200, 'sanity: this session can print right now');

      const snapshotPath = path.join(dir, 'snapshot.json');
      const backup = fs.readFileSync(snapshotPath);
      fs.rmSync(snapshotPath, { force: true });
      try {
        const r = await print({ printerKey: 'kot', escposBytes: 'AAA=' }, staleCookie);
        assert.equal(r.status, 401);
        assert.ok((await r.json()).error);
      } finally {
        fs.writeFileSync(snapshotPath, backup);
      }
    });
  });
});
