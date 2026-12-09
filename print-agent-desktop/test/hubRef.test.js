// print-agent-desktop/test/hubRef.test.js
//
// C2 of the whole-plan final review: EVERY hub-origin order carried `ref: null`.
//
// The reason is structural, not a slip. `nextOfflineRef()` on the client reads
// `idbGet('meta', 'device-label')` — an ORIGIN-SCOPED store. On the hub origin
// (http://<lan-ip>:7180) that store is empty, because the label the tablet holds was
// written on the cloud origin and localStorage/IndexedDB do not cross origins. Its
// repair path (`ensureDeviceLabel`) POSTs `/restaurants/:rid/offline/device`, a cloud
// route that by definition cannot be reached during the outage this feature exists to
// survive. So the client returns null, and null is what the hub stored and echoed
// back — no identifier on any KOT, bill or KDS card.
//
// Spec §6 therefore makes the HUB the authority for the ref. These tests drive a punch
// through the REAL route with an EMPTY device registry (the production cold-start), and
// deliberately send `ref: null` in the body — which is exactly what the client produces
// on a hub origin. Nothing here hardcodes a ref or a label: every expectation is a
// SHAPE (`<letter>-<n>`) or a RELATION (these two differ / this one continues), because
// the previous suite was green over `ref: 'A-1'` fixtures that production cannot make.

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { startHubServer } from '../src/hub/server.js';

const PASSWORD = 'shift-pass';
const REF_SHAPE = /^[A-Z][0-9]*-[0-9]+$/;

/** The ref's letter — "A-3" → "A", "B12-7" → "B12". */
const labelOf = (ref) => String(ref).split('-')[0];

function writeSnapshot(dir, { offlineDevices } = {}) {
  fs.writeFileSync(path.join(dir, 'snapshot.json'), JSON.stringify({
    version: `s${Math.random()}`,
    restaurant: { name: 'Cafe', settings: { timezone: 'Asia/Kolkata' } },
    categories: [], menuItems: [], tables: [],
    staff: [{
      id: 's1', restaurantId: 'r1', name: 'Cashier', email: 'c@x.com', role: 'cashier',
      passwordHash: bcrypt.hashSync(PASSWORD, 8),
    }],
    ...(offlineDevices ? { offlineDevices } : {}),
  }));
}

/** A hub on its own temp dir, logged in, ready to take punches. */
async function startHub({ offlineDevices } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubref-'));
  fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'VERSION'), 'v1');
  fs.writeFileSync(path.join(dir, 'files', 'index.html'), '<html><head></head><body>POS</body></html>');
  writeSnapshot(dir, { offlineDevices });
  const hub = await startHubServer({ port: 0, bundleDir: dir, snapshotDir: dir, info: () => ({}) });
  const base = `http://127.0.0.1:${hub.port}`;
  const r = await fetch(`${base}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'c@x.com', password: PASSWORD }),
  });
  return { dir, hub, base, cookie: r.headers.get('set-cookie') };
}

/**
 * A punch exactly as the client builds it ON A HUB ORIGIN: `ref` is null, because
 * `nextOfflineRef()` found an empty origin-scoped store. Never pass a ref here — that
 * is the fixture lie this whole test file exists to stop repeating.
 */
const punch = (clientOpId, deviceId) => ({
  clientOpId,
  opType: 'create_order',
  ref: null,
  deviceId,
  clientTs: new Date().toISOString(),
  payload: { orderType: 'counter', items: [{ menuItemId: 'm1', quantity: 2, price: 60 }] },
});

describe('the hub assigns the ref (spec §6) — the device on a hub origin cannot', () => {
  let ctx;
  before(async () => { ctx = await startHub(); });
  after(async () => { await ctx?.hub?.close(); fs.rmSync(ctx.dir, { recursive: true, force: true }); });

  const post = (body) => fetch(`${ctx.base}/api/v1/hub/ops`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: ctx.cookie },
    body: JSON.stringify(body),
  });

  test('a punch carrying ref:null still comes back with a real reference', async () => {
    const body = await (await post(punch('p1', 'hub-origin-device-1'))).json();
    assert.notEqual(body.ref, null, 'the hub must assign a ref when the device could not');
    assert.match(body.ref, REF_SHAPE, `expected <letter>-<n>, got ${body.ref}`);
  });

  test('the ref is stamped on the STORED entry, so every screen and every slip sees it', async () => {
    await post(punch('p2', 'hub-origin-device-1'));
    const list = await (await fetch(`${ctx.base}/api/v1/hub/ops?since=0`, { headers: { cookie: ctx.cookie } })).json();
    const stored = list.ops.find((o) => o.clientOpId === 'p2');
    assert.match(stored.ref, REF_SHAPE, 'the op-log entry itself must carry the ref, not just the response');
  });

  test('the same device counts up within the day', async () => {
    const a = await (await post(punch('p3', 'counting-device'))).json();
    const b = await (await post(punch('p4', 'counting-device'))).json();
    assert.equal(labelOf(a.ref), labelOf(b.ref), 'one device keeps one letter');
    assert.equal(Number(b.ref.split('-')[1]), Number(a.ref.split('-')[1]) + 1);
  });

  test('two devices get DIFFERENT letters — labels disjoint per device is the invariant', async () => {
    const one = await (await post(punch('q1', 'device-alpha'))).json();
    const two = await (await post(punch('q2', 'device-beta'))).json();
    assert.notEqual(labelOf(one.ref), labelOf(two.ref), 'two tills must never share a letter');
  });

  test('re-posting the same clientOpId returns the SAME ref and burns no number', async () => {
    const first = await (await post(punch('dup-1', 'retry-device'))).json();
    const again = await (await post(punch('dup-1', 'retry-device'))).json();
    assert.equal(again.ref, first.ref);
    const next = await (await post(punch('dup-2', 'retry-device'))).json();
    assert.equal(Number(next.ref.split('-')[1]), Number(first.ref.split('-')[1]) + 1,
      'a retried request must not leave a hole in the day’s numbering');
  });

  test('a ref the client puts on the body is IGNORED — the hub is the authority', async () => {
    const spoofed = { ...punch('spoof-1', 'spoof-device'), ref: 'Z-999' };
    const body = await (await fetch(`${ctx.base}/api/v1/hub/ops`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: ctx.cookie },
      body: JSON.stringify(spoofed),
    })).json();
    assert.notEqual(body.ref, 'Z-999', 'a device must not be able to claim another till’s letter');
    assert.match(body.ref, REF_SHAPE);
  });

  test('an op that is not a create_order takes no ref — settling burns no number', async () => {
    const body = await (await post({
      clientOpId: 'settle-1', opType: 'settle', targetOrderId: 'hub-p1',
      deviceId: 'hub-origin-device-1', clientTs: new Date().toISOString(), payload: {},
    })).json();
    assert.ok(body.ref == null, 'only a new order gets a reference');
  });
});

describe('the hub’s letters cannot collide with the ones the cloud already issued', () => {
  let ctx;
  before(async () => {
    // The cloud has already handed A and B to two tablets on the CLOUD origin. Those
    // same tablets arrive on the hub origin with brand-new deviceIds the hub has never
    // seen, so it will assign them letters of its own — which must not be A or B, or a
    // slip printed before the outage and one printed during it would read the same.
    ctx = await startHub({
      offlineDevices: [
        { deviceId: 'cloud-tab-1', label: 'A', areaName: 'Main counter' },
        { deviceId: 'cloud-tab-2', label: 'B' },
      ],
    });
  });
  after(async () => { await ctx?.hub?.close(); fs.rmSync(ctx.dir, { recursive: true, force: true }); });

  const post = (body) => fetch(`${ctx.base}/api/v1/hub/ops`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: ctx.cookie },
    body: JSON.stringify(body),
  });

  test('a device the cloud never registered skips the labels already taken', async () => {
    const body = await (await post(punch('s1', 'fresh-hub-origin-id'))).json();
    assert.match(body.ref, REF_SHAPE);
    assert.ok(!['A', 'B'].includes(labelOf(body.ref)),
      `hub assigned ${body.ref}, colliding with a label the cloud already issued`);
  });

  test('a deviceId the cloud DOES know keeps the letter the cloud gave it', async () => {
    const body = await (await post(punch('s2', 'cloud-tab-2'))).json();
    assert.equal(labelOf(body.ref), 'B', 'a known device must not be given a second identity');
  });
});

describe('the registry survives a restart — a power cut must not renumber the tills', () => {
  let dir;
  after(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

  test('the same device keeps its letter and its running count across a hub restart', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubref-restart-'));
    fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'VERSION'), 'v1');
    fs.writeFileSync(path.join(dir, 'files', 'index.html'), '<html><head></head><body>POS</body></html>');
    writeSnapshot(dir);

    const open = async () => {
      const hub = await startHubServer({ port: 0, bundleDir: dir, snapshotDir: dir, info: () => ({}) });
      const base = `http://127.0.0.1:${hub.port}`;
      const r = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'c@x.com', password: PASSWORD }),
      });
      return { hub, base, cookie: r.headers.get('set-cookie') };
    };

    const first = await open();
    const before1 = await (await fetch(`${first.base}/api/v1/hub/ops`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: first.cookie },
      body: JSON.stringify(punch('r1', 'survivor')),
    })).json();
    await first.hub.close();

    const second = await open();
    const after1 = await (await fetch(`${second.base}/api/v1/hub/ops`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: second.cookie },
      body: JSON.stringify(punch('r2', 'survivor')),
    })).json();
    await second.hub.close();

    assert.equal(labelOf(after1.ref), labelOf(before1.ref), 'the letter must survive the restart');
    assert.equal(Number(after1.ref.split('-')[1]), Number(before1.ref.split('-')[1]) + 1,
      'the count must continue, not restart, or two orders would print the same reference');
  });
});
