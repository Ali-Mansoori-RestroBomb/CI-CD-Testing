// print-agent-desktop/test/hubAuthCookieExpiry.test.js
//
// Jalaram, 2026-09-17: captains getting logged out on the hub roughly every 5
// minutes. auth.js's session TTL is 12h ("one long shift"), but the login
// route's Set-Cookie never carried a Max-Age/Expires — a session cookie in
// the strict browser sense, so its real lifetime was whatever the tablet's
// browser/WebView decided a "session" was, not the 12h the server intended.
// A screen-timeout-triggered WebView recreation drops a session cookie
// immediately; it would NOT drop one carrying a matching Max-Age. This pins
// the cookie's actual expiry to the server's own TTL so the two can't drift
// apart again.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { startHubServer } from '../src/hub/server.js';

let dir, hub, base;
const PASSWORD = 'shift-pass';

describe('hub /auth/login — cookie expiry', () => {
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubauth-'));
    fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'VERSION'), 'v1');
    fs.writeFileSync(path.join(dir, 'files', 'index.html'), '<html><head></head><body>POS</body></html>');
    fs.writeFileSync(path.join(dir, 'snapshot.json'), JSON.stringify({
      version: 's1', restaurant: { name: 'Cafe' }, categories: [], menuItems: [], tables: [],
      staff: [{ id: 's1', restaurantId: 'r1', name: 'Captain', email: 'c@x.com', role: 'cashier', passwordHash: bcrypt.hashSync(PASSWORD, 8) }],
    }));
    hub = await startHubServer({ port: 0, bundleDir: dir, snapshotDir: dir, info: () => ({}) });
    base = `http://127.0.0.1:${hub.port}`;
  });
  after(async () => { await hub?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  test('login response carries a Max-Age matching the server-side session TTL, not a bare session cookie', async () => {
    const r = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'c@x.com', password: PASSWORD }),
    });
    assert.equal(r.status, 200, JSON.stringify(await r.json()));
    const setCookie = r.headers.get('set-cookie');
    assert.ok(setCookie, 'expected a Set-Cookie header');
    assert.match(setCookie, /rb_hub_auth=/);
    assert.match(
      setCookie,
      /Max-Age=\d+/,
      `Set-Cookie must carry a Max-Age matching the 12h server-side TTL, or the browser/WebView treats it as a bare session cookie that a screen-timeout can drop long before the server session actually expires. Got: ${setCookie}`
    );
    // 12h, generously bounded rather than pinned to the exact second — the point is
    // "matches the real TTL", not "equals this literal number forever".
    const maxAge = Number(setCookie.match(/Max-Age=(\d+)/)[1]);
    assert.ok(maxAge > 3600 && maxAge <= 12 * 3600, `Max-Age ${maxAge}s should be in the neighborhood of the 12h session TTL`);
  });

  test('logout still clears the cookie immediately (Max-Age=0 is a deliberate exception, not a regression)', async () => {
    const r = await fetch(`${base}/api/v1/auth/logout`, { method: 'POST' });
    assert.equal(r.status, 200);
    const setCookie = r.headers.get('set-cookie');
    assert.match(setCookie, /Max-Age=0/);
  });
});
