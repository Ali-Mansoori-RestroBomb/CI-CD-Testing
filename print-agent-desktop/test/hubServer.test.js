// print-agent-desktop/test/hubServer.test.js
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

  test('refuses to escape the bundle directory', async () => {
    // Percent-encoded: fetch normalises a literal `..` away before it is sent, so a
    // raw `/assets/../../VERSION` would test the client, not the server.
    const res = await fetch(`${base}/assets/%2e%2e/%2e%2e/VERSION`);
    assert.notEqual((await res.text()).trim(), 'v9');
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
});
