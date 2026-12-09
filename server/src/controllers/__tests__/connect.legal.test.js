import express from 'express';
import request from 'supertest';
import { vi, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import GrievanceTicket from '../../models/GrievanceTicket.js';
import ConnectAuditLog from '../../models/ConnectAuditLog.js';

// Mock audit middleware
vi.mock('../../services/audit.service.js', () => ({ auditWrite: vi.fn() }));

// Mock auth middleware to inject a fixed user
vi.mock('../../middleware/auth.middleware.js', () => ({
  requireOwnerOrManager: (req, _res, next) => {
    req.user = { id: '000000000000000000000001', restaurantId: req.headers['x-test-rid'] };
    next();
  },
  requireOwner: (req, _res, next) => {
    req.user = { id: '000000000000000000000001', restaurantId: req.headers['x-test-rid'] };
    next();
  },
}));

// Mock firstPulse to isolate legal tests
vi.mock('../../services/connect/firstPulse.service.js', () => ({ buildFirstPulse: vi.fn().mockResolvedValue({ revenueTotal: 0, orderCount: 0 }) }));
// Mock runner
vi.mock('../../services/connect/runner.service.js', () => ({ runImport: vi.fn().mockResolvedValue(undefined) }));

import connectRoutes from '../../routes/connect.routes.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await GrievanceTicket.deleteMany({});
  await ConnectAuditLog.deleteMany({});
});

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/connect', connectRoutes);
  return app;
}

// ─── GET /consent/dpa ─────────────────────────────────────────────────────────

test('GET /consent/dpa returns markdown for v0.1', async () => {
  const app = makeApp();
  const res = await request(app).get('/api/v1/connect/consent/dpa');
  expect(res.status).toBe(200);
  expect(res.headers['content-type']).toMatch(/text\/markdown/);
  expect(res.headers['x-dpa-version']).toBe('v0.1');
  expect(res.text).toContain('DRAFT');
});

test('GET /consent/dpa returns 404 for unknown version', async () => {
  const app = makeApp();
  const res = await request(app).get('/api/v1/connect/consent/dpa?version=v99.99');
  expect(res.status).toBe(404);
  expect(res.body.code).toBe('DPA_VERSION_UNKNOWN');
});

test('GET /consent/dpa sanitises version param (no path traversal)', async () => {
  const app = makeApp();
  // ../../../etc/passwd should be sanitised to a benign lookup that 404s
  const res = await request(app).get('/api/v1/connect/consent/dpa?version=..%2F..%2Fetc%2Fpasswd');
  expect(res.status).toBe(404);
});

// ─── POST /grievance ──────────────────────────────────────────────────────────

test('POST /grievance creates a ticket', async () => {
  const rid = new mongoose.Types.ObjectId();
  const app = makeApp();
  const res = await request(app)
    .post('/api/v1/connect/grievance')
    .set('x-test-rid', String(rid))
    .send({ subject: 'Data access request', body: 'Please send my data.' });
  expect(res.status).toBe(200);
  expect(res.body.ticketId).toBeTruthy();
  const t = await GrievanceTicket.findById(res.body.ticketId);
  expect(t.subject).toBe('Data access request');
  expect(t.dpdpClassification).toBe('general');
  expect(String(t.restaurantId)).toBe(String(rid));
});

test('POST /grievance with explicit classification stores it', async () => {
  const rid = new mongoose.Types.ObjectId();
  const app = makeApp();
  const res = await request(app)
    .post('/api/v1/connect/grievance')
    .set('x-test-rid', String(rid))
    .send({ subject: 'Erase my data', body: 'Under DPDPA.', classification: 'erasure' });
  expect(res.status).toBe(200);
  const t = await GrievanceTicket.findById(res.body.ticketId);
  expect(t.dpdpClassification).toBe('erasure');
});

test('POST /grievance without subject returns 400', async () => {
  const rid = new mongoose.Types.ObjectId();
  const app = makeApp();
  const res = await request(app)
    .post('/api/v1/connect/grievance')
    .set('x-test-rid', String(rid))
    .send({ body: 'Body only, no subject' });
  expect(res.status).toBe(400);
  expect(res.body.code).toBe('BAD_REQUEST');
});

// ─── POST /telemetry ──────────────────────────────────────────────────────────

test('POST /telemetry accepts events array and returns accepted count', async () => {
  const rid = new mongoose.Types.ObjectId();
  const app = makeApp();
  const res = await request(app)
    .post('/api/v1/connect/telemetry')
    .set('x-test-rid', String(rid))
    .send({ events: [{ name: 'page_view', props: { page: '/dashboard' }, timestamp: Date.now() }] });
  expect(res.status).toBe(200);
  expect(res.body.accepted).toBe(1);
});

test('POST /telemetry rejects more than 100 events', async () => {
  const app = makeApp();
  const events = Array.from({ length: 101 }, (_, i) => ({ name: `e${i}`, props: {} }));
  const res = await request(app)
    .post('/api/v1/connect/telemetry')
    .send({ events });
  expect(res.status).toBe(400);
});

test('POST /telemetry rejects non-array events', async () => {
  const app = makeApp();
  const res = await request(app)
    .post('/api/v1/connect/telemetry')
    .send({ events: 'not-an-array' });
  expect(res.status).toBe(400);
});

// ─── GET /sync-status ─────────────────────────────────────────────────────────

test('GET /sync-status returns empty recent array when no import.completed logs', async () => {
  const rid = new mongoose.Types.ObjectId();
  const app = makeApp();
  const res = await request(app)
    .get('/api/v1/connect/sync-status')
    .set('x-test-rid', String(rid));
  expect(res.status).toBe(200);
  expect(Array.isArray(res.body.recent)).toBe(true);
  expect(res.body.recent).toHaveLength(0);
});

test('GET /sync-status returns recent import.completed entries', async () => {
  const rid = new mongoose.Types.ObjectId();
  await ConnectAuditLog.create({
    timestamp: new Date(),
    restaurantId: rid,
    actorType: 'system',
    action: 'import.completed',
    targetCount: 42,
    metadata: { posSource: 'petpooja' },
  });
  const app = makeApp();
  const res = await request(app)
    .get('/api/v1/connect/sync-status')
    .set('x-test-rid', String(rid));
  expect(res.status).toBe(200);
  expect(res.body.recent).toHaveLength(1);
  expect(res.body.recent[0].count).toBe(42);
  expect(res.body.recent[0].posSource).toBe('petpooja');
});
