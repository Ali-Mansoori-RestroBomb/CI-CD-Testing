// print-agent-desktop/test/hubHealthUndrained.test.js
//
// The dashboard, once it has jumped to the hub, needs to know when it is safe to walk
// back to the cloud. "The cloud answers again" is not enough on its own: orders punched
// on the hub sit in the op-log until the agent drains them, and a device that returned
// to the cloud with orders still parked here would show the captain a floor with those
// orders missing. The hub's unauthenticated /health (it must stay unauthenticated — the
// connection ping has no session) therefore reports how many ops are still undrained.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { startHubServer } from '../src/hub/server.js';

let dir, hub, base, cookie;
const PASSWORD = 'shift-pass';

describe('hub /health reports undrained ops', () => {
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubhealth-'));
    fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'VERSION'), 'v1');
    fs.writeFileSync(path.join(dir, 'files', 'index.html'), '<html><head></head><body>POS</body></html>');
    fs.writeFileSync(path.join(dir, 'snapshot.json'), JSON.stringify({
      version: 's1', restaurant: { name: 'Cafe' }, categories: [], menuItems: [], tables: [],
      staff: [{ id: 's1', restaurantId: 'r1', name: 'Cashier', email: 'c@x.com', role: 'cashier', passwordHash: bcrypt.hashSync(PASSWORD, 8) }],
    }));
    hub = await startHubServer({ port: 0, bundleDir: dir, snapshotDir: dir, info: () => ({}) });
    base = `http://127.0.0.1:${hub.port}`;
    const res = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'c@x.com', password: PASSWORD }),
    });
    cookie = res.headers.get('set-cookie');
  });
  after(async () => { await hub?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  test('an empty op-log reports zero, with no session needed', async () => {
    const body = await (await fetch(`${base}/api/v1/health`)).json();
    assert.equal(body.undrained, 0);
    // the fields the connection ping requires must not have moved
    assert.equal(body.server, 'restrobomb');
    assert.notEqual(body.db, 'disconnected');
  });

  test('a punched order that has not been drained is counted', async () => {
    const r = await fetch(`${base}/api/v1/hub/ops`, {
      method: 'POST', headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        clientOpId: 'op-health-1', opType: 'create_order', deviceId: 'dev-1',
        clientTs: new Date().toISOString(),
        payload: { orderType: 'counter', items: [{ name: 'Chai', price: 20, quantity: 1 }] },
      }),
    });
    assert.equal(r.status, 200);
    const body = await (await fetch(`${base}/api/v1/health`)).json();
    assert.equal(body.undrained, 1);
  });
});
