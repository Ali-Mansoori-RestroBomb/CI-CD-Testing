import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import os from 'os';
import http from 'http';

describe('setup-server /api/claim-pairing-code', () => {
  let tmpDir;
  let claimEndpointCalls = [];
  let mockCloudServer;
  let mockCloudPort;
  let setupServer;
  const setupPort = 19101; // avoid clash with real wizard's default 19100

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-setup-test-'));
    process.env.RESTROBOMB_AGENT_DIR_OVERRIDE = tmpDir;
    process.env.RESTROBOMB_SETUP_PORT = String(setupPort);

    // Spin up a fake cloud server that accepts /api/v1/print-agent/pair/claim.
    mockCloudServer = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        if (req.url === '/api/v1/print-agent/pair/claim' && req.method === 'POST') {
          const payload = JSON.parse(body);
          claimEndpointCalls.push(payload);
          if (payload.code === 'GOOD01') {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ token: 'tok-cloud-issued', serverUrl: `http://localhost:${mockCloudPort}` }));
          } else if (payload.code === 'GONE01') {
            res.writeHead(404, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: 'invalid_or_expired' }));
          } else {
            res.writeHead(400, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: 'bad_request' }));
          }
        } else {
          res.writeHead(404);
          res.end();
        }
      });
    });
    await new Promise((r) => mockCloudServer.listen(0, r));
    mockCloudPort = mockCloudServer.address().port;
    process.env.RESTROBOMB_DEFAULT_SERVER_URL = `http://localhost:${mockCloudPort}`;

    setupServer = await import(`../src/setup-server.js?bust=${Date.now()}`);
  });

  after(async () => {
    if (setupServer?.stopSetupServer) setupServer.stopSetupServer();
    mockCloudServer.close();
  });

  beforeEach(() => {
    claimEndpointCalls = [];
  });

  test('valid short code: returns 200, persists token + serverUrl to config.json', async () => {
    await new Promise((r) => setupServer.startSetupServer(r));
    try {
      const res = await fetch(`http://localhost:${setupPort}/api/claim-pairing-code`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: 'GOOD-01', serverUrl: `http://localhost:${mockCloudPort}` }),
      });
      assert.equal(res.status, 200);

      const cfg = JSON.parse(fs.readFileSync(path.join(tmpDir, 'config.json'), 'utf-8'));
      assert.equal(cfg.agentToken, 'tok-cloud-issued');
      assert.equal(cfg.serverUrl, `http://localhost:${mockCloudPort}`);

      assert.equal(claimEndpointCalls.length, 1);
      assert.equal(claimEndpointCalls[0].code, 'GOOD01');  // hyphen stripped, uppercased
      assert.equal(claimEndpointCalls[0].platform, 'windows');
      assert.ok(claimEndpointCalls[0].agentId, 'agentId present');
    } finally {
      setupServer.stopSetupServer();
    }
  });

  test('invalid short code: returns 404, does NOT persist', async () => {
    fs.writeFileSync(path.join(tmpDir, 'config.json'), '{}');
    await new Promise((r) => setupServer.startSetupServer(r));
    try {
      const res = await fetch(`http://localhost:${setupPort}/api/claim-pairing-code`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: 'GONE01', serverUrl: `http://localhost:${mockCloudPort}` }),
      });
      assert.equal(res.status, 404);
      const cfg = JSON.parse(fs.readFileSync(path.join(tmpDir, 'config.json'), 'utf-8'));
      assert.ok(!cfg.agentToken);
    } finally {
      setupServer.stopSetupServer();
    }
  });
});
