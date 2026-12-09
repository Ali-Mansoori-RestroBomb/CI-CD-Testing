// /api/setup/roles — what the multi-printer assign screen is drawn from.
//
// The wizard used to have two hardcoded slots, "Bill printer" and "KOT printer", so a
// kitchen with seven stations could not be configured through the UI at all. The keys
// are derived from station names in the dashboard, which this machine cannot see — so
// the agent asks the server for them, using the agentToken it already holds.

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import os from 'os';
import http from 'http';

describe('setup-server /api/setup/roles', () => {
  let tmpDir, mockCloud, cloudPort, setupServer;
  let authSeen = [];
  let cloudBehaviour = 'ok';
  const setupPort = 19102;   // its own port — the other setup tests use 19101

  const CLOUD_PRINTERS = [
    { key: 'bill', label: 'Counter / bill', hint: 'Customer receipts and invoices', assigned: true },
    { key: 'kot', label: 'Main kitchen KOT', hint: 'Anything not routed to a station', assigned: true },
    { key: 'kot-tandoor', label: 'Tandoor', hint: 'Kitchen station', assigned: true },
    { key: 'kot-desserts', label: 'Desserts', hint: 'Kitchen station', assigned: false },
  ];

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-roles-test-'));
    process.env.RESTROBOMB_AGENT_DIR_OVERRIDE = tmpDir;
    process.env.RESTROBOMB_SETUP_PORT = String(setupPort);

    mockCloud = http.createServer((req, res) => {
      if (req.url === '/api/v1/print-agent/assignments' && req.method === 'GET') {
        authSeen.push(req.headers.authorization || null);
        if (cloudBehaviour === 'unauthorized') {
          res.writeHead(401, { 'content-type': 'application/json' });
          return res.end(JSON.stringify({ error: 'unknown agent token' }));
        }
        if (cloudBehaviour === 'down') { res.destroy(); return; }
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({
          restaurantName: 'Seven Printers', deviceLabel: 'Counter PC', printers: CLOUD_PRINTERS,
        }));
      }
      res.writeHead(404); res.end();
    });
    await new Promise((r) => mockCloud.listen(0, r));
    cloudPort = mockCloud.address().port;

    setupServer = await import(`../src/setup-server.js?bust=${Date.now()}`);
  });

  after(() => {
    if (setupServer?.stopSetupServer) setupServer.stopSetupServer();
    mockCloud.close();
  });

  beforeEach(() => {
    authSeen = [];
    cloudBehaviour = 'ok';
  });

  const writeConfig = (cfg) =>
    fs.writeFileSync(path.join(tmpDir, 'config.json'), JSON.stringify(cfg), 'utf-8');

  async function roles() {
    await new Promise((r) => setupServer.startSetupServer(r));
    try {
      const res = await fetch(`http://localhost:${setupPort}/api/setup/roles`);
      return { status: res.status, body: await res.json() };
    } finally {
      setupServer.stopSetupServer();
    }
  }

  const paired = (printers = {}) => ({
    serverUrl: `http://localhost:${cloudPort}`, agentToken: 'tok-abc', printers,
  });

  test('asks the cloud with the stored agentToken', async () => {
    writeConfig(paired());
    await roles();
    assert.deepEqual(authSeen, ['Bearer tok-abc']);
  });

  test('returns every printer the restaurant has', async () => {
    writeConfig(paired());
    const { status, body } = await roles();
    assert.equal(status, 200);
    assert.deepEqual(body.printers.map((p) => p.key), ['bill', 'kot', 'kot-tandoor', 'kot-desserts']);
    assert.equal(body.restaurantName, 'Seven Printers');
  });

  test('marks which printers are already configured on THIS machine', async () => {
    // The operator has to see at a glance which of the seven still need an IP.
    writeConfig(paired({
      bill: { transport: 'lan', ip: '192.168.1.50', port: 9100 },
      'kot-tandoor': { transport: 'lan', ip: '192.168.1.52', port: 9100 },
    }));
    const { body } = await roles();
    const byKey = Object.fromEntries(body.printers.map((p) => [p.key, p]));
    assert.equal(byKey.bill.configured, true);
    assert.equal(byKey.bill.local.ip, '192.168.1.50');
    assert.equal(byKey['kot-tandoor'].configured, true);
    assert.equal(byKey.kot.configured, false);
    assert.equal(byKey['kot-desserts'].configured, false);
  });

  test('keeps the cloud’s assigned flag, which is a different thing', async () => {
    // `assigned` = the dashboard routes this key here. `configured` = this machine
    // knows the printer. A key can be either without the other, and each gap is a
    // different fix, so the screen has to show them apart.
    writeConfig(paired({ 'kot-desserts': { transport: 'lan', ip: '192.168.1.55' } }));
    const { body } = await roles();
    const desserts = body.printers.find((p) => p.key === 'kot-desserts');
    assert.equal(desserts.assigned, false);
    assert.equal(desserts.configured, true);
  });

  test('reports a local printer the restaurant no longer has a role for', async () => {
    // A renamed station orphans its key. Hiding it would make the row vanish while
    // the printer is still configured and still receiving nothing.
    writeConfig(paired({ 'kot-old-grill': { transport: 'lan', ip: '192.168.1.60' } }));
    const { body } = await roles();
    const orphan = body.printers.find((p) => p.key === 'kot-old-grill');
    assert.ok(orphan, 'an orphaned local key must still be listed');
    assert.equal(orphan.configured, true);
    assert.equal(orphan.assigned, false);
    assert.equal(orphan.orphaned, true);
  });

  describe('falling back when the cloud cannot answer', () => {
    test('an unpaired agent still gets the two built-in printers', async () => {
      writeConfig({ serverUrl: `http://localhost:${cloudPort}` });   // no agentToken
      const { status, body } = await roles();
      assert.equal(status, 200);
      assert.deepEqual(body.printers.map((p) => p.key), ['bill', 'kot']);
      assert.equal(body.offline, true);
    });

    test('an unreachable server does not block setup', async () => {
      cloudBehaviour = 'down';
      writeConfig(paired());
      const { status, body } = await roles();
      assert.equal(status, 200);
      assert.deepEqual(body.printers.map((p) => p.key), ['bill', 'kot']);
      assert.equal(body.offline, true);
    });

    test('a rejected token does not block setup either', async () => {
      cloudBehaviour = 'unauthorized';
      writeConfig(paired());
      const { status, body } = await roles();
      assert.equal(status, 200);
      assert.equal(body.offline, true);
    });

    test('the fallback still reports what is configured locally', async () => {
      cloudBehaviour = 'down';
      writeConfig(paired({ kot: { transport: 'lan', ip: '192.168.1.51' } }));
      const { body } = await roles();
      assert.equal(body.printers.find((p) => p.key === 'kot').configured, true);
    });
  });
});
