// print-agent-desktop/test/hubServer.test.js
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { io as ioClient } from 'socket.io-client';
import { startHubServer } from '../src/hub/server.js';

let dir, hub, base;

describe('hub server', () => {
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubsrv-'));
    fs.mkdirSync(path.join(dir, 'files', 'assets'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'VERSION'), 'v9');
    fs.writeFileSync(path.join(dir, 'files', 'index.html'), '<html>POS</html>');
    fs.writeFileSync(path.join(dir, 'files', 'assets', 'app.js'), 'console.log(1)');
    hub = await startHubServer({
      port: 0, bundleDir: dir,
      info: () => ({ hubId: 'h-1', restaurantId: 'r-1', cloudReachable: false }),
    });
    base = `http://127.0.0.1:${hub.port}`;
  });
  after(async () => hub?.close());

  test('/__hub identifies the hub and the bundle it holds', async () => {
    const res = await fetch(`${base}/__hub`);
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.hubId, 'h-1');
    assert.equal(body.bundleVersion, 'v9');
    assert.equal(body.cloudReachable, false);
  });

  test('serves the bundle', async () => {
    assert.match(await (await fetch(`${base}/`)).text(), /POS/);
    assert.equal(await (await fetch(`${base}/assets/app.js`)).text(), 'console.log(1)');
  });

  test('stamps index.html with a synchronous marker — a probe would resolve too late', async () => {
    const html = await (await fetch(`${base}/`)).text();
    assert.match(html, /window\.__RB_HUB__=/);
    const json = JSON.parse(html.match(/window\.__RB_HUB__=(\{.*?\});<\/script>/)[1]);
    assert.equal(json.hub, true);
    assert.equal(json.bundleVersion, 'v9');
  });

  test('escapes </script> in the marker so a hub value cannot break out of the tag', async () => {
    const h = await startHubServer({
      port: 0, bundleDir: dir, info: () => ({ hubId: '</script><img src=x onerror=alert(1)>' }),
    });
    try {
      const html = await (await fetch(`http://127.0.0.1:${h.port}/`)).text();
      assert.ok(!html.includes('</script><img'), 'the marker must not be able to close its own tag');
    } finally { await h.close(); }
  });

  test('an unknown path falls back to index.html — the dashboard is a client-routed SPA', async () => {
    const res = await fetch(`${base}/spot-map`);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /POS/);
  });

  test('a real asset that is missing 404s rather than returning HTML', async () => {
    // Returning index.html for a missing .js makes the browser report a syntax
    // error in the bundle, which is a miserable thing to debug at a counter.
    assert.equal((await fetch(`${base}/assets/gone.js`)).status, 404);
  });

  test('a missing asset of a type an allowlist would miss still 404s — any extension is an asset', async () => {
    // The real client/dist bundle ships sample-menu-import.csv and
    // sounds/aggregator-ring.mp3; an extension allowlist that doesn't happen to name
    // .csv/.mp3 would wrongly hand back the SPA fallback (200 HTML) for these. The
    // rule has to be "any extension is an asset", not a list that can go stale.
    assert.equal((await fetch(`${base}/sample-menu-import.csv`)).status, 404);
    assert.equal((await fetch(`${base}/sounds/aggregator-ring.mp3`)).status, 404);
  });

  test('refuses to escape the bundle directory', async () => {
    // Percent-encoded: fetch normalises a literal `..` away before it is sent, so a
    // raw `/assets/../../VERSION` would test the client, not the server.
    const res = await fetch(`${base}/assets/%2e%2e/%2e%2e/VERSION`);
    assert.notEqual((await res.text()).trim(), 'v9');
  });

  test('a realistic index.html with a real <head> gets the marker injected inside head, before the bundle script — the branch production actually takes', async () => {
    // The shared fixture above is deliberately headless, to exercise the fallback
    // injection path. The real dashboard build always HAS a <head>, so that's the
    // primary `</head>`-replace branch — and until now nothing in this suite ever
    // built a fixture with one, so that branch had zero coverage anywhere.
    const headDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubsrv-head-'));
    fs.mkdirSync(path.join(headDir, 'files'), { recursive: true });
    fs.writeFileSync(path.join(headDir, 'VERSION'), 'v9');
    fs.writeFileSync(
      path.join(headDir, 'files', 'index.html'),
      '<!doctype html><html lang="en"><head><meta charset="utf-8"/><title>POS</title>'
      + '<script type="module" crossorigin src="/assets/app.js"></script></head>'
      + '<body><div id="root"></div></body></html>',
    );
    const h = await startHubServer({ port: 0, bundleDir: headDir, info: () => ({ hubId: 'h-1' }) });
    try {
      const html = await (await fetch(`http://127.0.0.1:${h.port}/`)).text();
      const markerIdx = html.indexOf('window.__RB_HUB__=');
      const headCloseIdx = html.indexOf('</head>');
      const bundleScriptIdx = html.indexOf('src="/assets/app.js"');
      assert.ok(markerIdx > -1, 'marker must be present');
      assert.ok(markerIdx < headCloseIdx, 'marker must land inside <head>, not after it');
      assert.ok(markerIdx < bundleScriptIdx, "marker must run before the bundle's own module script");
    } finally { await h.close(); fs.rmSync(headDir, { recursive: true, force: true }); }
  });

  test('an unimplemented GET /api/v1/* path gets a JSON 503, never the SPA shell', async () => {
    // Deliberately not /api/v1/health any more — Critical #1 of the final review
    // implemented that route for real (see hubApi.test.js's health tests), so this
    // now exercises a path that genuinely is not implemented, the same way the
    // sibling POST test below already had to move once.
    const res = await fetch(`${base}/api/v1/__definitely-not-a-route`);
    assert.equal(res.status, 503);
    assert.equal(res.headers.get('content-type')?.split(';')[0], 'application/json');
    const body = await res.json();
    assert.match(body.error, /does not serve/i);
  });

  test('an unimplemented POST /api/v1/* path also gets a JSON 503, not a 200 HTML "success"', async () => {
    // The dangerous case: an API POST (e.g. placing an order) must never silently 200
    // with HTML, or the client's offline layer thinks the request worked. This test's
    // example path has already had to move once — it was originally /auth/login,
    // which Task 4 then implemented for real, and /restaurants/me/orders is a named
    // future write path too (the op-log plan). Deliberately absurd instead: a path no
    // real feature will ever want, so this test never again needs to chase a route
    // that became real out from under it.
    const res = await fetch(`${base}/api/v1/__definitely-not-a-route`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items: [] }),
    });
    assert.equal(res.status, 503);
    assert.equal(res.headers.get('content-type')?.split(';')[0], 'application/json');
    const body = await res.json();
    assert.match(body.error, /does not serve/i);
    assert.match(body.error, /POST/);
  });

  test('/index.html is routed through sendIndex too, so a bookmark still carries the hub marker', async () => {
    // Without this, express.static would serve the file verbatim — booting the
    // dashboard in cloud mode, pointed at an unreachable cloud API, on the hub origin.
    const res = await fetch(`${base}/index.html`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /window\.__RB_HUB__=/);
  });

  test('a hub with no complete bundle says so instead of serving a blank page', async () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubempty-'));
    const h = await startHubServer({ port: 0, bundleDir: empty, info: () => ({}) });
    try {
      const res = await fetch(`http://127.0.0.1:${h.port}/`);
      assert.equal(res.status, 503);
      assert.match(await res.text(), /not ready/i);
    } finally { await h.close(); fs.rmSync(empty, { recursive: true, force: true }); }
  });

  test('auth.sweep() runs on a timer while the hub is up, and close() clears that timer — a stopped hub leaves no timer behind', async () => {
    // Nothing else ever calls auth.sweep(): a correct function no code path reaches
    // is exactly the failure this test guards against. A fake auth lets us count
    // calls without waiting out the real (multi-minute) sweep cadence.
    let sweeps = 0;
    const fakeAuth = {
      login: async () => null,
      verify: () => null,
      logout: () => {},
      sweep: () => { sweeps += 1; },
    };
    const h = await startHubServer({ port: 0, bundleDir: dir, info: () => ({}), auth: fakeAuth, sweepIntervalMs: 15 });
    try {
      await new Promise((resolve) => setTimeout(resolve, 60));
      assert.ok(sweeps >= 1, 'sweep() must fire on a timer while the hub is running');
    } finally {
      await h.close();
    }
    const afterClose = sweeps;
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(sweeps, afterClose, 'no further sweeps should fire once the hub is closed — the timer must be cleared, not just outlived');
  });

  test('loginLimiter.sweep() runs on the SAME timer as auth.sweep(), and stops when the hub closes', async () => {
    // Medium-High #6: without this, a long outage (or someone just scanning IPs)
    // would grow the login rate-limiter's map without bound, the same failure
    // auth.sweep()'s own test above guards against for sessions.
    let sweeps = 0;
    const fakeLimiter = { check: () => true, sweep: () => { sweeps += 1; } };
    const h = await startHubServer({
      port: 0, bundleDir: dir, info: () => ({}), loginLimiter: fakeLimiter, sweepIntervalMs: 15,
    });
    try {
      await new Promise((resolve) => setTimeout(resolve, 60));
      assert.ok(sweeps >= 1, 'loginLimiter.sweep() must fire on a timer while the hub is running');
    } finally {
      await h.close();
    }
    const afterClose = sweeps;
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(sweeps, afterClose, 'no further sweeps once the hub is closed');
  });
});

/**
 * The temp→real id mapping a drain (Task 7) produces — "A-3 is now ORD-0042" —
 * has to reach a connected screen somehow. `emitSynced` is that hook: a distinct
 * event from the op fan-out (`order:new`/`order:updated`, driven by opToOrder),
 * because a drain result carries `{clientOpId, serverId, orderNumber, status}`,
 * not a full order. lifecycle.js's refresh cycle is the one production caller
 * (see hubLifecycle.test.js's drain tests); this proves the wiring itself,
 * independent of when the drain happens to run.
 */
describe('hub server — order:synced (the drain\'s temp→real id mapping)', () => {
  test('emitSynced reaches a connected, authenticated screen as order:synced', async () => {
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubsrv-synced-'));
    fs.mkdirSync(path.join(dir2, 'files'), { recursive: true });
    fs.writeFileSync(path.join(dir2, 'VERSION'), 'v1');
    fs.writeFileSync(path.join(dir2, 'files', 'index.html'), '<html><head></head><body>POS</body></html>');
    fs.writeFileSync(path.join(dir2, 'snapshot.json'), JSON.stringify({
      version: 's1', restaurant: {}, categories: [], menuItems: [], tables: [],
      staff: [{ id: 's1', restaurantId: 'r1', email: 'c@x.com', role: 'captain', passwordHash: bcrypt.hashSync('pw', 8) }],
    }));
    const h = await startHubServer({ port: 0, bundleDir: dir2, snapshotDir: dir2, info: () => ({}) });
    try {
      const loginRes = await fetch(`http://127.0.0.1:${h.port}/api/v1/auth/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'c@x.com', password: 'pw' }),
      });
      const cookie = loginRes.headers.get('set-cookie');

      const socket = ioClient(`http://127.0.0.1:${h.port}`, { extraHeaders: { cookie }, transports: ['websocket'] });
      await new Promise((r) => socket.on('connect', r));
      const seen = new Promise((resolve) => socket.on('order:synced', resolve));

      h.emitSynced({ clientOpId: 'c1', status: 'applied', serverId: 'oid1', orderNumber: 'ORD-9' });

      const mapping = await Promise.race([
        seen,
        new Promise((_r, rej) => setTimeout(() => rej(new Error('no order:synced within 2s')), 2000)),
      ]);
      assert.equal(mapping.clientOpId, 'c1');
      assert.equal(mapping.orderNumber, 'ORD-9');
      socket.close();
    } finally {
      await h.close();
      fs.rmSync(dir2, { recursive: true, force: true });
    }
  });
});
