// print-agent-desktop/test/hubOps.test.js
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { io as ioClient } from 'socket.io-client';
import { startHubServer } from '../src/hub/server.js';
import { opToOrder } from '../src/hub/ops.js';

let dir, hub, base, cookie;
const PASSWORD = 'shift-pass';

// `ref` is deliberately absent: on a hub origin the client cannot produce one (its
// device-label store is origin-scoped and empty there), so the hub assigns it — see
// api.js's `assignRef`, deviceRegistry.js, and hubRef.test.js.
const opBody = (id) => ({
  clientOpId: id, opType: 'create_order', deviceId: 'dev-1',
  clientTs: new Date().toISOString(),
  payload: { orderType: 'counter', items: [{ name: 'Chai', price: 20, quantity: 2 }] },
});

/**
 * Writes the hub's snapshot fixture. The base roster carries one 'cashier' — the
 * single most common case this feature has: a cashier is the primary person
 * standing at a counter till, and `requirePosPunch`
 * (server/src/middleware/auth.middleware.js:163) — the gate this hub's write route
 * mirrors — admits cashier for exactly that reason. So the happy-path tests below
 * exercise a write that SHOULD succeed. `extraStaff` adds additional roster rows
 * for the authorisation tests further down.
 */
function writeSnapshot(dir, extraStaff = []) {
  fs.writeFileSync(path.join(dir, 'snapshot.json'), JSON.stringify({
    version: 's1', restaurant: { name: 'Cafe' }, categories: [], menuItems: [], tables: [],
    staff: [
      { id: 's1', restaurantId: 'r1', name: 'Cashier', email: 'c@x.com', role: 'cashier', passwordHash: bcrypt.hashSync(PASSWORD, 8) },
      ...extraStaff,
    ],
  }));
}

describe('hub ops', () => {
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubops-'));
    fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'VERSION'), 'v1');
    fs.writeFileSync(path.join(dir, 'files', 'index.html'), '<html><head></head><body>POS</body></html>');
    writeSnapshot(dir);
    hub = await startHubServer({ port: 0, bundleDir: dir, snapshotDir: dir, info: () => ({}) });
    base = `http://127.0.0.1:${hub.port}`;
    const r = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'c@x.com', password: PASSWORD }),
    });
    cookie = r.headers.get('set-cookie');
  });
  after(async () => { await hub?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  const post = (body, c = cookie) => fetch(`${base}/api/v1/hub/ops`, {
    method: 'POST', headers: { 'content-type': 'application/json', cookie: c || '' }, body: JSON.stringify(body),
  });

  test('an op without a session is refused', async () => {
    assert.equal((await post(opBody('x'), '')).status, 401);
  });

  test('accepting an op returns its sequence', async () => {
    const r = await post(opBody('c1'));
    const body = await r.json();
    assert.equal(r.status, 200);
    assert.equal(body.seq, 1);
    assert.equal(body.clientOpId, 'c1');
  });

  test('the same op twice returns the same seq and is stored once', async () => {
    const a = await (await post(opBody('c2'))).json();
    const b = await (await post(opBody('c2'))).json();
    assert.equal(a.seq, b.seq);
    const list = await (await fetch(`${base}/api/v1/hub/ops?since=0`, { headers: { cookie } })).json();
    assert.equal(list.ops.filter((o) => o.clientOpId === 'c2').length, 1);
  });

  test('an op with no clientOpId is refused with the standard error shape', async () => {
    const r = await post({ opType: 'create_order' });
    assert.equal(r.status, 400);
    assert.ok((await r.json()).error);
  });

  // Mid-flight addition: the op envelope records the device that punched an order but
  // not the person. Stamping the acting staff member from the SESSION — never from
  // whatever the request body claims — is what lets the cloud attribute a hub-origin
  // write to the actual staff member and check their password against their own hash,
  // instead of inventing an owner actor for every replayed op.
  test('the acting staff member is stamped onto the op from the session, not from the request body', async () => {
    const spoofed = { ...opBody('staff-stamp'), staffId: 'not-me', staffRole: 'owner' };
    const r = await post(spoofed);
    assert.equal(r.status, 200);
    const list = await (await fetch(`${base}/api/v1/hub/ops?since=0`, { headers: { cookie } })).json();
    const stored = list.ops.find((o) => o.clientOpId === 'staff-stamp');
    assert.equal(stored.staffId, 's1', 'must come from the session, not the request body');
    assert.equal(stored.staffRole, 'cashier', 'must come from the session, not the request body');
  });

  test('catch-up returns only what a device has not seen', async () => {
    const all = await (await fetch(`${base}/api/v1/hub/ops?since=0`, { headers: { cookie } })).json();
    const last = all.ops[all.ops.length - 1].seq;
    const after = await (await fetch(`${base}/api/v1/hub/ops?since=${last}`, { headers: { cookie } })).json();
    assert.deepEqual(after.ops, []);
  });

  test('a connected screen is told about a new order — this is the whole point of the hub', async () => {
    const socket = ioClient(base, { extraHeaders: { cookie }, transports: ['websocket'] });
    await new Promise((r) => socket.on('connect', r));
    const seen = new Promise((resolve) => socket.on('order:new', resolve));
    await post(opBody('c9'));
    const order = await Promise.race([seen, new Promise((_r, rej) => setTimeout(() => rej(new Error('no order:new within 2s')), 2000))]);
    assert.equal(order.clientOpId ?? order.offline?.clientOpId, 'c9', 'the screen must be told about THIS op');
    // Deliberately a SHAPE, not a literal. This used to assert `ref === 'A-c9'` — the
    // value the fixture put on the request body — which is the exact failure mode
    // Critical #2 of the final review named: a suite green over a value production
    // cannot produce. On a hub origin the client's `nextOfflineRef()` reads an empty
    // origin-scoped store and sends `ref: null`, so the HUB assigns it (spec §6, see
    // api.js's `assignRef` and deviceRegistry.js) and the body's ref is ignored.
    // hubRef.test.js covers the assignment rules; this only proves the assigned ref
    // reaches the screen.
    assert.match(order.offline?.ref, /^[A-Z][0-9]*-[0-9]+$/, `expected a hub-assigned ref, got ${order.offline?.ref}`);
    socket.close();
  });

  test('a socket without a valid session is rejected', async () => {
    const socket = ioClient(base, { extraHeaders: { cookie: 'rb_hub_auth=nonsense' }, transports: ['websocket'] });
    const outcome = await new Promise((resolve) => {
      socket.on('connect', () => resolve('connected'));
      socket.on('connect_error', () => resolve('rejected'));
      setTimeout(() => resolve('timeout'), 2000);
    });
    socket.close();
    assert.equal(outcome, 'rejected');
  });

  // --- One order shape, not two (batch addendum b) ---
  // opToOrder is the hub-side half of the single shape a kitchen screen renders;
  // mergeOps on the client (Task 5) is told to build an identical one from the same
  // op for catch-up. Asserting the exact key set here is what makes that promise
  // checkable rather than aspirational.
  describe('opToOrder — the one order shape', () => {
    test('produces the exact key set a screen renders — no accidental extra/missing keys', () => {
      const entry = {
        clientOpId: 'k1', opType: 'create_order', ref: 'A-9', deviceId: 'dev-9', seq: 7,
        clientTs: '2026-09-03T10:00:00.000Z', receivedAt: '2026-09-03T10:00:01.000Z',
        payload: { orderType: 'counter', items: [{ name: 'Chai', price: 20, quantity: 1 }], total: 20, customerName: 'Ravi' },
      };
      const order = opToOrder(entry);
      const expectedKeys = new Set([...Object.keys(entry.payload), '_id', 'status', 'createdAt', 'offline', '_hubPending']);
      assert.deepEqual(new Set(Object.keys(order)), expectedKeys);
      assert.equal(order._id, 'hub-k1');
      assert.equal(order.status, 'received');
      assert.equal(order.createdAt, entry.clientTs);
      assert.deepEqual(order.offline, { ref: 'A-9', clientOpId: 'k1', deviceId: 'dev-9', seq: 7 });
      assert.equal(order._hubPending, true);
    });

    test('is pure — the same entry always produces an equal, independent object', () => {
      const entry = { clientOpId: 'k2', opType: 'create_order', ref: 'A-2', deviceId: 'd', seq: 1, clientTs: 't', payload: { items: [] } };
      const a = opToOrder(entry);
      const b = opToOrder(entry);
      assert.deepEqual(a, b);
      assert.notEqual(a, b, 'must be a fresh object each call, not a cached/shared reference');
    });

    test("a payload's own status is honoured over the default", () => {
      const entry = { clientOpId: 'k3', opType: 'settle', ref: 'A-3', deviceId: 'd', seq: 1, clientTs: 't', payload: { status: 'served' } };
      assert.equal(opToOrder(entry).status, 'served');
    });
  });

  // --- Authorisation on the write route (batch addendum a) ---
  describe('write authorisation', () => {
    test('a role the cloud refuses for punching (kitchen) is refused here too — reading and writing are different gates', async () => {
      // requirePosPunch (server/src/middleware/auth.middleware.js:163) — the gate
      // this hub write route mirrors (see WRITE_ROLES in ops.js) — does not admit
      // kitchen. Granting every logged-in role every write would be fail-open
      // exactly where it matters most. (kitchen is used here rather than cashier —
      // requirePosPunch DOES admit cashier, the single most common punching role,
      // and the happy-path tests above already exercise that case.)
      writeSnapshot(dir, [{ id: 's-kitchen', restaurantId: 'r1', name: 'Kitchen', email: 'kitchen@x.com', role: 'kitchen', passwordHash: bcrypt.hashSync(PASSWORD, 8) }]);
      const loginRes = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'kitchen@x.com', password: PASSWORD }),
      });
      const kitchenCookie = loginRes.headers.get('set-cookie');
      assert.ok(kitchenCookie, 'sanity: the kitchen role must be able to log in and read the hub');
      const r = await post(opBody('kitchen-op'), kitchenCookie);
      assert.equal(r.status, 403);
      assert.ok((await r.json()).error);
      writeSnapshot(dir);
    });

    test('a custom role is refused outright, not read as undefined-permissions-and-allowed', async () => {
      // The roster carries a customRoleId for a custom-role member but never the
      // CustomRole preset it points at (2A's snapshot leaves it out on purpose — see
      // hubSnapshot.controller.js) — there is nothing here to check that role's
      // permissions against, so it must be refused, not silently granted.
      writeSnapshot(dir, [{ id: 's-custom', restaurantId: 'r1', name: 'Custom Staff', email: 'custom@x.com', role: 'custom', customRoleId: 'role-1', passwordHash: bcrypt.hashSync(PASSWORD, 8) }]);
      const loginRes = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'custom@x.com', password: PASSWORD }),
      });
      const customCookie = loginRes.headers.get('set-cookie');
      assert.ok(customCookie, 'sanity: a custom-role member can still log in and read the hub');
      const r = await post(opBody('custom-op'), customCookie);
      assert.equal(r.status, 403);
      const body = await r.json();
      assert.match(body.error, /custom/i, 'the error must name the reason, so a stuck shift is diagnosable');
      writeSnapshot(dir);
    });

    test('a role with restricted module permissions is refused — the hub cannot evaluate what an owner restricted', async () => {
      // requirePosPunch on the cloud runs enforceModulePermissions as its third
      // stage: an owner can restrict a manager to (say) Inventory only, and the
      // cloud refuses that manager a punch. The hub has the SAME data
      // (hubSnapshot.controller.js already puts `permissions` on the roster) but
      // no way to evaluate the ~500-line module/route map that decides what a
      // restriction actually covers — porting that would be a second
      // implementation of the rule. So a restricted staff member is refused
      // outright, the same as `custom`, rather than risk over-granting what the
      // owner explicitly narrowed on the cloud.
      writeSnapshot(dir, [{
        id: 's-restricted', restaurantId: 'r1', name: 'Restricted Manager', email: 'restricted@x.com',
        role: 'manager', permissions: ['inventory'], passwordHash: bcrypt.hashSync(PASSWORD, 8),
      }]);
      const loginRes = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'restricted@x.com', password: PASSWORD }),
      });
      const restrictedCookie = loginRes.headers.get('set-cookie');
      assert.ok(restrictedCookie, 'sanity: a restricted manager can still log in and read the hub');
      const r = await post(opBody('restricted-op'), restrictedCookie);
      assert.equal(r.status, 403);
      const body = await r.json();
      assert.match(body.error, /permission/i, 'the error must name the reason, so a stuck shift is diagnosable');
      writeSnapshot(dir);
    });

    test('a manager with NO permissions restriction (the common case) still writes freely', async () => {
      // Sanity check for the fix above: an ABSENT or EMPTY permissions array must
      // not itself be refused — that is every staff member who was never
      // restricted, which is the overwhelming majority, and refusing them would
      // break the hub for everyone the moment this fix shipped.
      writeSnapshot(dir, [{
        id: 's-unrestricted', restaurantId: 'r1', name: 'Manager', email: 'unrestricted@x.com',
        role: 'manager', passwordHash: bcrypt.hashSync(PASSWORD, 8),
      }]);
      const loginRes = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'unrestricted@x.com', password: PASSWORD }),
      });
      const managerCookie = loginRes.headers.get('set-cookie');
      const r = await post(opBody('unrestricted-op'), managerCookie);
      assert.equal(r.status, 200);
      writeSnapshot(dir);
    });

    test('a CustomRole preset is refused even though it shows a base role and an empty permissions array', async () => {
      // CustomRole.baseRole can be manager|supervisor|kitchen|cashier|captain|
      // accountant (server/src/models/CustomRole.js), and assigning a preset sets
      // staff.role = preset.baseRole and staff.permissions = undefined
      // (server/src/controllers/staff.controller.js) — the preset, not an array
      // on the roster row, carries the actual restriction. Without gating on
      // customRoleId too, this roster row passes BOTH the `custom` check (role
      // isn't 'custom') AND the `permissions.length > 0` check (permissions is
      // undefined) and gets a free punch — the same restriction-erasure bug,
      // reached through a preset instead of an array.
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
      assert.ok(presetCookie, 'sanity: a preset-role member can still log in and read the hub');
      const r = await post(opBody('preset-op'), presetCookie);
      assert.equal(r.status, 403);
      const body = await r.json();
      assert.match(body.error, /custom/i, 'the error must name the reason, so a stuck shift is diagnosable');
      writeSnapshot(dir);
    });

    test('a session outlives a deleted snapshot (hub demoted mid-shift) — refused, not honoured until its 12h TTL', async () => {
      const loginRes = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'c@x.com', password: PASSWORD }),
      });
      const staleCookie = loginRes.headers.get('set-cookie');
      assert.equal((await post(opBody('before-demote'), staleCookie)).status, 200, 'sanity: this session can write right now');

      const snapshotPath = path.join(dir, 'snapshot.json');
      const backup = fs.readFileSync(snapshotPath);
      fs.rmSync(snapshotPath, { force: true });
      try {
        const r = await post(opBody('after-demote'), staleCookie);
        assert.equal(r.status, 401);
        assert.ok((await r.json()).error);
      } finally {
        fs.writeFileSync(snapshotPath, backup);
      }
    });
  });
});
