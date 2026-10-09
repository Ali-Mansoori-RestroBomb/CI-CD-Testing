/**
 * Tests for GET /api/v1/superadmin/connect/funnel
 * Superadmin-only endpoint returning PRD activation-funnel metrics.
 */
import express from 'express';
import request from 'supertest';
import { vi, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import ConnectAuditLog from '../../models/ConnectAuditLog.js';

// ── Mock auth middleware so we can test with and without the business_metrics grant ────
// The route (connectFunnel.routes.js) gates on ...requirePermission('business_metrics'),
// not requireSuperadmin — Task 7 round 2 moved this off the last requireSuperadmin holdout
// in the panel so it can be delegated to a support admin. The mock below simulates that
// gate: x-test-superadmin: 1 stands in for "caller holds business_metrics (or is root)".
vi.mock('../../middleware/auth.middleware.js', () => ({
  requirePermission: (..._perms) => [(req, _res, next) => {
    // Allow when x-test-superadmin: 1, reject otherwise
    if (req.headers['x-test-superadmin'] === '1') {
      req.user = { id: '000000000000000000000001', role: 'root' };
      return next();
    }
    _res.status(403).json({ error: 'Forbidden' });
  }],
  authenticate: (req, _res, next) => next(),
}));

// ── Mock injectAuditHelper (used by superadmin.routes.js) ───────────────────
vi.mock('../../middleware/adminAudit.middleware.js', () => ({
  injectAuditHelper: (_req, _res, next) => next(),
}));

// ── Mock validateObjectId (used by superadmin.routes.js) ────────────────────
vi.mock('../../middleware/validateObjectId.js', () => ({
  validateObjectId: (_field) => (_req, _res, next) => next(),
}));

import connectFunnelRoutes from '../../routes/connectFunnel.routes.js';

let mongo;
beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});
beforeEach(async () => {
  await ConnectAuditLog.deleteMany({});
});

function makeApp() {
  const app = express();
  app.use(express.json());
  // Mount just the funnel sub-router under the superadmin prefix
  app.use('/api/v1/superadmin/connect', connectFunnelRoutes);
  return app;
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 1: full funnel with seeded data
// ─────────────────────────────────────────────────────────────────────────────
test('GET /funnel returns correct funnel counts and activationRate from seeded data', async () => {
  const rids = [
    new mongoose.Types.ObjectId(),
    new mongoose.Types.ObjectId(),
    new mongoose.Types.ObjectId(),
  ];

  const now = new Date();
  const makeLog = (rid, action, meta) => ({
    restaurantId: rid,
    action,
    actorType: 'user',
    timestamp: now,
    metadata: meta ?? {},
  });

  // All 3 restaurants: consent.received + import.start
  await ConnectAuditLog.insertMany([
    makeLog(rids[0], 'consent.received'),
    makeLog(rids[1], 'consent.received'),
    makeLog(rids[2], 'consent.received'),
    makeLog(rids[0], 'import.start'),
    makeLog(rids[1], 'import.start'),
    makeLog(rids[2], 'import.start'),
  ]);

  // Only 2 restaurants: import.completed
  await ConnectAuditLog.insertMany([
    makeLog(rids[0], 'import.completed'),
    makeLog(rids[1], 'import.completed'),
  ]);

  // Only 1 restaurant: connect.activation
  await ConnectAuditLog.create({
    restaurantId: rids[0],
    action: 'connect.activation',
    actorType: 'user',
    timestamp: now,
    metadata: { timeToActivateMs: 45000 },
  });

  const from = new Date(Date.now() - 60_000).toISOString();
  const to = new Date(Date.now() + 60_000).toISOString();

  const app = makeApp();
  const res = await request(app)
    .get(`/api/v1/superadmin/connect/funnel?from=${from}&to=${to}`)
    .set('x-test-superadmin', '1');

  expect(res.status).toBe(200);
  expect(res.body.funnel.consented).toBe(3);
  expect(res.body.funnel.imported).toBe(3);
  expect(res.body.funnel.importCompleted).toBe(2);
  expect(res.body.funnel.activated).toBe(1);
  // activationRate = 1/2 = 0.5
  expect(res.body.activationRate).toBe(0.5);
  // timeToActivateMs: count=1, p50=45000, p90=45000
  expect(res.body.timeToActivateMs.count).toBe(1);
  expect(res.body.timeToActivateMs.p50).toBe(45000);
  expect(res.body.timeToActivateMs.p90).toBe(45000);
});

// ─────────────────────────────────────────────────────────────────────────────
// Test 2: non-superadmin gets 403
// ─────────────────────────────────────────────────────────────────────────────
test('GET /funnel without superadmin returns 403', async () => {
  const app = makeApp();
  const res = await request(app)
    .get('/api/v1/superadmin/connect/funnel')
  // No x-test-superadmin header → mock returns 403
  expect(res.status).toBe(403);
});

// ─────────────────────────────────────────────────────────────────────────────
// Test 3: default window (no from/to params)
// ─────────────────────────────────────────────────────────────────────────────
test('GET /funnel with no date params defaults to last 30 days', async () => {
  const app = makeApp();
  const res = await request(app)
    .get('/api/v1/superadmin/connect/funnel')
    .set('x-test-superadmin', '1');

  expect(res.status).toBe(200);
  expect(res.body.window).toBeDefined();
  expect(res.body.window.from).toBeDefined();
  expect(res.body.window.to).toBeDefined();
  // Empty DB → all zeroes
  expect(res.body.funnel.consented).toBe(0);
  expect(res.body.funnel.activated).toBe(0);
  expect(res.body.activationRate).toBeNull();
  expect(res.body.timeToActivateMs.count).toBe(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// Test 4: invalid date returns 400
// ─────────────────────────────────────────────────────────────────────────────
test('GET /funnel with invalid from date returns 400', async () => {
  const app = makeApp();
  const res = await request(app)
    .get('/api/v1/superadmin/connect/funnel?from=not-a-date')
    .set('x-test-superadmin', '1');

  expect(res.status).toBe(400);
  expect(res.body.error).toBeDefined();
  expect(res.body.code).toBeDefined();
});

// ─────────────────────────────────────────────────────────────────────────────
// Test 5: activationRate is null when importCompleted = 0
// ─────────────────────────────────────────────────────────────────────────────
test('GET /funnel returns activationRate null when importCompleted is 0', async () => {
  const rid = new mongoose.Types.ObjectId();
  const now = new Date();
  await ConnectAuditLog.create({
    restaurantId: rid,
    action: 'consent.received',
    actorType: 'user',
    timestamp: now,
    metadata: {},
  });

  const from = new Date(Date.now() - 60_000).toISOString();
  const to = new Date(Date.now() + 60_000).toISOString();

  const app = makeApp();
  const res = await request(app)
    .get(`/api/v1/superadmin/connect/funnel?from=${from}&to=${to}`)
    .set('x-test-superadmin', '1');

  expect(res.status).toBe(200);
  expect(res.body.funnel.importCompleted).toBe(0);
  expect(res.body.activationRate).toBeNull();
});
