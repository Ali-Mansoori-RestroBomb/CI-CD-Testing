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
    // QsrPosPage asks by id; other screens ask by `me`. Both must work.
    for (const rid of ['me', '507f1f77bcf86cd799439011']) {
      const r = await fetch(`${base}/api/v1/restaurants/${rid}/menu/order-items`, { headers: { cookie } });
      const body = await r.json();
      assert.equal(r.status, 200, `/${rid}/menu/order-items must answer`);
      assert.equal(body.items[0].name, 'Flat White');
    }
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
});
