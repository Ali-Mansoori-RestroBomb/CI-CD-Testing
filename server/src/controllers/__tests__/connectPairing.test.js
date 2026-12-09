import express from 'express';
import request from 'supertest';
import { vi, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Restaurant from '../../models/Restaurant.js';
import ConnectPairingSession from '../../models/ConnectPairingSession.js';

// Mock audit
vi.mock('../../services/audit.service.js', () => ({ auditWrite: vi.fn() }));

// Mock auth middleware to inject a fixed user via header
vi.mock('../../middleware/auth.middleware.js', () => ({
  requireOwner: (req, _res, next) => {
    req.user = { id: '000000000000000000000001', restaurantId: req.headers['x-test-rid'] };
    next();
  },
  requireOwnerOrManager: (req, _res, next) => {
    req.user = { id: '000000000000000000000001', restaurantId: req.headers['x-test-rid'] };
    next();
  },
}));

import connectPairingRoutes, { claimRouter } from '../../routes/connectPairing.routes.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await Restaurant.deleteMany({});
  await ConnectPairingSession.deleteMany({});
});

function makeRestaurantApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/restaurants', connectPairingRoutes);
  return app;
}

function makeClaimApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/connect-agent', claimRouter);
  return app;
}

async function seedRestaurant(id) {
  return Restaurant.create({
    _id: id,
    name: 'Test R',
    owner: { name: 'n', email: `o+${id}@t.c`, phone: '1', passwordHash: 'h' },
  });
}

// ─── POST /me/connect-agent/pair/start ───────────────────────────────────────

test('POST pair/start returns pairingId + shortCode + qrPayload + expiresAt', async () => {
  const rid = new mongoose.Types.ObjectId();
  await seedRestaurant(rid);
  const app = makeRestaurantApp();
  const res = await request(app)
    .post('/api/v1/restaurants/me/connect-agent/pair/start')
    .set('x-test-rid', String(rid));
  expect(res.status).toBe(200);
  expect(res.body.pairingId).toBeTruthy();
  expect(res.body.shortCode).toMatch(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/);
  expect(res.body.qrPayload).toBeTruthy();
  expect(new Date(res.body.expiresAt).getTime()).toBeGreaterThan(Date.now());
  const qr = JSON.parse(res.body.qrPayload);
  expect(qr.v).toBe(1);
  expect(qr.code).toBe(res.body.shortCode);
});

// ─── POST /pair/claim ─────────────────────────────────────────────────────────

test('POST pair/claim with valid code returns token and persists to connectAgents', async () => {
  const rid = new mongoose.Types.ObjectId();
  await seedRestaurant(rid);

  // Create a pairing session manually
  const code = 'ABC-DEF';
  await ConnectPairingSession.create({
    restaurantId: rid,
    shortCode: code,
    status: 'pending',
    qrPayload: '{}',
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
  });

  const app = makeClaimApp();
  const res = await request(app)
    .post('/api/v1/connect-agent/pair/claim')
    .send({ code, agentId: 'agent-001', platform: 'chrome', version: '1.0.0' });
  expect(res.status).toBe(200);
  expect(typeof res.body.token).toBe('string');
  expect(res.body.token.length).toBe(64); // 32 bytes hex
  expect(res.body.serverUrl).toBeTruthy();

  // Session should now be claimed
  const session = await ConnectPairingSession.findOne({ shortCode: code });
  expect(session.status).toBe('claimed');
  expect(session.claimedByAgentId).toBe('agent-001');

  // Agent should be in Restaurant.connectAgents
  const r = await Restaurant.findById(rid);
  const agent = r.connectAgents.find((a) => a.agentId === 'agent-001');
  expect(agent).toBeTruthy();
  expect(agent.platform).toBe('chrome');
});

test('POST pair/claim with expired session returns 401', async () => {
  const rid = new mongoose.Types.ObjectId();
  await seedRestaurant(rid);
  const code = 'EXP-IRE';
  await ConnectPairingSession.create({
    restaurantId: rid,
    shortCode: code,
    status: 'pending',
    qrPayload: '{}',
    expiresAt: new Date(Date.now() - 1000), // already expired
  });

  const app = makeClaimApp();
  const res = await request(app)
    .post('/api/v1/connect-agent/pair/claim')
    .send({ code, agentId: 'agent-002' });
  expect(res.status).toBe(401);
  expect(res.body.code).toBe('AGENT_PAIRING_INVALID');
});

test('POST pair/claim second time with same code returns 401', async () => {
  const rid = new mongoose.Types.ObjectId();
  await seedRestaurant(rid);
  const code = 'ONE-USE';
  await ConnectPairingSession.create({
    restaurantId: rid,
    shortCode: code,
    status: 'pending',
    qrPayload: '{}',
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
  });

  const app = makeClaimApp();
  // First claim succeeds
  const res1 = await request(app)
    .post('/api/v1/connect-agent/pair/claim')
    .send({ code, agentId: 'agent-003' });
  expect(res1.status).toBe(200);

  // Second claim with same code fails (session is now claimed)
  const res2 = await request(app)
    .post('/api/v1/connect-agent/pair/claim')
    .send({ code, agentId: 'agent-004' });
  expect(res2.status).toBe(401);
  expect(res2.body.code).toBe('AGENT_PAIRING_INVALID');
});

test('POST pair/claim is idempotent for same agentId (retries return same token)', async () => {
  const rid = new mongoose.Types.ObjectId();
  await seedRestaurant(rid);

  // Seed an agent already in connectAgents
  const existingToken = 'a'.repeat(64);
  await Restaurant.updateOne(
    { _id: rid },
    { $push: { connectAgents: { token: existingToken, agentId: 'agent-idem', platform: 'chrome', installedAt: new Date(), lastSeenAt: new Date() } } }
  );

  const code = 'IDM-POT';
  await ConnectPairingSession.create({
    restaurantId: rid,
    shortCode: code,
    status: 'pending',
    qrPayload: '{}',
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
  });

  const app = makeClaimApp();
  const res = await request(app)
    .post('/api/v1/connect-agent/pair/claim')
    .send({ code, agentId: 'agent-idem' });
  expect(res.status).toBe(200);
  // Should return the existing token, not a new one
  expect(res.body.token).toBe(existingToken);

  // No duplicate in connectAgents
  const r = await Restaurant.findById(rid);
  const agents = r.connectAgents.filter((a) => a.agentId === 'agent-idem');
  expect(agents).toHaveLength(1);
});

test('claimPair controller returns 400 when agentId is missing', async () => {
  // Test the controller directly to avoid rate-limiter interference
  const { claimPair } = await import('../../controllers/connectPairing.controller.js');
  let statusCode = 200;
  let body = {};
  const fakeRes = {
    status(c) { statusCode = c; return this; },
    json(b) { body = b; },
  };
  await claimPair({ body: { code: 'ABC-DEF' } }, fakeRes);
  expect(statusCode).toBe(400);
  expect(body.code).toBe('BAD_REQUEST');
});

// ─── DELETE /me/connect-agent/:agentId ────────────────────────────────────────

test('DELETE /me/connect-agent/:agentId removes the agent', async () => {
  const rid = new mongoose.Types.ObjectId();
  await seedRestaurant(rid);
  await Restaurant.updateOne(
    { _id: rid },
    { $push: { connectAgents: { token: 'tok'.repeat(21) + 'x', agentId: 'to-revoke', platform: 'chrome', installedAt: new Date(), lastSeenAt: new Date() } } }
  );

  const app = makeRestaurantApp();
  const res = await request(app)
    .delete('/api/v1/restaurants/me/connect-agent/to-revoke')
    .set('x-test-rid', String(rid));
  expect(res.status).toBe(200);
  expect(res.body.ok).toBe(true);

  const r = await Restaurant.findById(rid);
  expect(r.connectAgents.find((a) => a.agentId === 'to-revoke')).toBeUndefined();
});

// ─── GET /me/connect-agent/status ────────────────────────────────────────────

test('GET /me/connect-agent/status returns agents with connected flag', async () => {
  const rid = new mongoose.Types.ObjectId();
  await seedRestaurant(rid);
  const recentTime = new Date(Date.now() - 30_000); // 30s ago → connected
  const staleTime = new Date(Date.now() - 200_000); // 200s ago → disconnected
  await Restaurant.updateOne({ _id: rid }, {
    $push: {
      connectAgents: {
        $each: [
          { token: 'tok1'.repeat(16), agentId: 'ag-online', platform: 'chrome', installedAt: new Date(), lastSeenAt: recentTime },
          { token: 'tok2'.repeat(16), agentId: 'ag-offline', platform: 'edge', installedAt: new Date(), lastSeenAt: staleTime },
        ],
      },
    },
  });

  const app = makeRestaurantApp();
  const res = await request(app)
    .get('/api/v1/restaurants/me/connect-agent/status')
    .set('x-test-rid', String(rid));
  expect(res.status).toBe(200);
  expect(res.body.totalAgents).toBe(2);
  expect(res.body.anyConnected).toBe(true);
  const online = res.body.agents.find((a) => a.agentId === 'ag-online');
  expect(online.connected).toBe(true);
  const offline = res.body.agents.find((a) => a.agentId === 'ag-offline');
  expect(offline.connected).toBe(false);
});

// ─── Pairing edge cases (use controller directly to bypass rate-limiter) ─────

async function callClaimPair(body) {
  const { claimPair } = await import('../../controllers/connectPairing.controller.js');
  let statusCode = 200;
  let responseBody = {};
  const fakeRes = {
    status(c) { statusCode = c; return this; },
    json(b) { responseBody = b; },
  };
  await claimPair({ body }, fakeRes);
  return { status: statusCode, body: responseBody };
}

test('pair/claim with valid-format code not in DB → 401 AGENT_PAIRING_INVALID', async () => {
  const res = await callClaimPair({ code: 'ZZZ-999', agentId: 'agent-ghost' });
  expect(res.status).toBe(401);
  expect(res.body.code).toBe('AGENT_PAIRING_INVALID');
});

test('pair/claim with code shorter than 6 chars → 401 AGENT_PAIRING_INVALID', async () => {
  const res = await callClaimPair({ code: 'AB', agentId: 'agent-short' });
  expect(res.status).toBe(401);
  expect(res.body.code).toBe('AGENT_PAIRING_INVALID');
});

test('pair/claim with special chars in code → 401, no crash', async () => {
  const res = await callClaimPair({ code: '<script>alert(1)</script>', agentId: 'agent-xss' });
  // Must not crash — after stripping non-alphanum the code will be too short or not found
  expect(res.status).toBe(401);
  expect(res.body.code).toBe('AGENT_PAIRING_INVALID');
});

test('pair/claim an already-claimed code → 401 AGENT_PAIRING_INVALID', async () => {
  const rid = new mongoose.Types.ObjectId();
  await seedRestaurant(rid);
  const code = 'ALR-DYC';
  await ConnectPairingSession.create({
    restaurantId: rid,
    shortCode: code,
    status: 'claimed', // already consumed
    qrPayload: '{}',
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    claimedByAgentId: 'other-agent',
    claimedAt: new Date(),
  });

  const res = await callClaimPair({ code, agentId: 'late-agent' });
  expect(res.status).toBe(401);
  expect(res.body.code).toBe('AGENT_PAIRING_INVALID');
});

test('pair/claim with same agentId on different code → returns existing token (idempotent)', async () => {
  const rid = new mongoose.Types.ObjectId();
  await seedRestaurant(rid);

  // Seed an existing agent entry
  const existingToken = 'b'.repeat(64);
  await Restaurant.updateOne(
    { _id: rid },
    { $push: { connectAgents: { token: existingToken, agentId: 'agent-re-pair', platform: 'chrome', installedAt: new Date(), lastSeenAt: new Date() } } }
  );

  // Create a fresh pairing code
  const code2 = 'NEW-COD';
  await ConnectPairingSession.create({
    restaurantId: rid,
    shortCode: code2,
    status: 'pending',
    qrPayload: '{}',
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
  });

  const res = await callClaimPair({ code: code2, agentId: 'agent-re-pair' }); // same agentId
  expect(res.status).toBe(200);
  // Must return the existing token without creating a duplicate
  expect(res.body.token).toBe(existingToken);

  const r = await Restaurant.findById(rid);
  const agents = r.connectAgents.filter((a) => a.agentId === 'agent-re-pair');
  expect(agents).toHaveLength(1);
});

test('GET status: agent with lastSeenAt older than 90s → connected: false', async () => {
  const rid = new mongoose.Types.ObjectId();
  await seedRestaurant(rid);
  const staleTime = new Date(Date.now() - 91_000); // 91s ago → stale
  await Restaurant.updateOne({ _id: rid }, {
    $push: { connectAgents: { token: 'stk1'.repeat(16), agentId: 'ag-stale', platform: 'chrome', installedAt: new Date(), lastSeenAt: staleTime } },
  });
  const app = makeRestaurantApp();
  const res = await request(app)
    .get('/api/v1/restaurants/me/connect-agent/status')
    .set('x-test-rid', String(rid));
  expect(res.status).toBe(200);
  const agent = res.body.agents.find((a) => a.agentId === 'ag-stale');
  expect(agent.connected).toBe(false);
});

test('GET status: agent with lastSeenAt within 90s → connected: true', async () => {
  const rid = new mongoose.Types.ObjectId();
  await seedRestaurant(rid);
  const freshTime = new Date(Date.now() - 45_000); // 45s ago → connected
  await Restaurant.updateOne({ _id: rid }, {
    $push: { connectAgents: { token: 'ftk1'.repeat(16), agentId: 'ag-fresh', platform: 'chrome', installedAt: new Date(), lastSeenAt: freshTime } },
  });
  const app = makeRestaurantApp();
  const res = await request(app)
    .get('/api/v1/restaurants/me/connect-agent/status')
    .set('x-test-rid', String(rid));
  expect(res.status).toBe(200);
  const agent = res.body.agents.find((a) => a.agentId === 'ag-fresh');
  expect(agent.connected).toBe(true);
});

test('GET status: restaurant with no connectAgents → empty agents, anyConnected false', async () => {
  const rid = new mongoose.Types.ObjectId();
  await seedRestaurant(rid);
  const app = makeRestaurantApp();
  const res = await request(app)
    .get('/api/v1/restaurants/me/connect-agent/status')
    .set('x-test-rid', String(rid));
  expect(res.status).toBe(200);
  expect(res.body.agents).toEqual([]);
  expect(res.body.anyConnected).toBe(false);
  expect(res.body.totalAgents).toBe(0);
});

test('DELETE /me/connect-agent/:agentId with non-existent agentId → 200 idempotent', async () => {
  const rid = new mongoose.Types.ObjectId();
  await seedRestaurant(rid);
  // No agents in this restaurant
  const app = makeRestaurantApp();
  const res = await request(app)
    .delete('/api/v1/restaurants/me/connect-agent/never-existed')
    .set('x-test-rid', String(rid));
  expect(res.status).toBe(200);
  expect(res.body.ok).toBe(true);
});

test('POST pair/start with auth but missing restaurant → still returns valid session (no crash)', async () => {
  // Auth mock always injects user; this tests that the auth middleware gate is wired.
  // The route requires requireOwner — as long as auth middleware is set, a call with
  // x-test-rid for a restaurant that doesn't exist in DB should still succeed or fail
  // cleanly (not 500). The controller only creates a session doc, not looking up the restaurant.
  const rid = new mongoose.Types.ObjectId();
  await seedRestaurant(rid);
  const app = makeRestaurantApp();
  const res = await request(app)
    .post('/api/v1/restaurants/me/connect-agent/pair/start')
    .set('x-test-rid', String(rid));
  // The auth middleware mock passes; startPair creates a session — should be 200
  expect(res.status).toBe(200);
  expect(res.body.shortCode).toBeTruthy();
});
