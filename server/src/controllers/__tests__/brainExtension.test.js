import express from 'express';
import request from 'supertest';
import { vi, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

// Mock audit
vi.mock('../../services/audit.service.js', () => ({ auditWrite: vi.fn() }));

// Mock auth middleware
vi.mock('../../middleware/auth.middleware.js', () => ({
  requireOwnerOrManager: (req, _res, next) => {
    req.user = { id: '000000000000000000000001', restaurantId: req.headers['x-test-rid'] || req.params.rid };
    next();
  },
}));

// Mock brain client — use vi.hoisted so the factory can reference mockBrain
const { mockBrain } = vi.hoisted(() => ({
  mockBrain: {
    pulse: vi.fn(),
    inventoryAlerts: vi.fn(),
    forecast: vi.fn(),
    ask: vi.fn(),
  },
}));
vi.mock('../../services/brainClient.js', () => ({ brain: mockBrain }));

import brainExtensionRoutes from '../../routes/brainExtension.routes.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(() => { vi.clearAllMocks(); });

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/restaurants/:rid/brain', brainExtensionRoutes);
  return app;
}

const RID = new mongoose.Types.ObjectId().toString();

// ─── GET /extension/pulse ─────────────────────────────────────────────────────

test('GET /extension/pulse returns 200 with brain data', async () => {
  mockBrain.pulse.mockResolvedValue({ revenue: 5000, orders: 42 });
  const app = makeApp();
  const res = await request(app)
    .get(`/api/v1/restaurants/${RID}/brain/extension/pulse`)
    .set('x-test-rid', RID);
  expect(res.status).toBe(200);
  expect(res.body.revenue).toBe(5000);
  expect(mockBrain.pulse).toHaveBeenCalledWith(RID);
});

test('GET /extension/pulse returns 503 when brain is down', async () => {
  mockBrain.pulse.mockResolvedValue(null);
  const app = makeApp();
  const res = await request(app)
    .get(`/api/v1/restaurants/${RID}/brain/extension/pulse`)
    .set('x-test-rid', RID);
  expect(res.status).toBe(503);
  expect(res.body.code).toBe('BRAIN_DOWN');
});

// ─── GET /extension/alerts ────────────────────────────────────────────────────

test('GET /extension/alerts returns 200 with alert data', async () => {
  mockBrain.inventoryAlerts.mockResolvedValue({ alerts: [{ item: 'Milk', level: 'low' }] });
  const app = makeApp();
  const res = await request(app)
    .get(`/api/v1/restaurants/${RID}/brain/extension/alerts`)
    .set('x-test-rid', RID);
  expect(res.status).toBe(200);
  expect(res.body.alerts).toHaveLength(1);
  expect(mockBrain.inventoryAlerts).toHaveBeenCalledWith(RID);
});

test('GET /extension/alerts returns 503 when brain is down', async () => {
  mockBrain.inventoryAlerts.mockResolvedValue(null);
  const app = makeApp();
  const res = await request(app)
    .get(`/api/v1/restaurants/${RID}/brain/extension/alerts`)
    .set('x-test-rid', RID);
  expect(res.status).toBe(503);
  expect(res.body.code).toBe('BRAIN_DOWN');
});

// ─── GET /extension/forecast ──────────────────────────────────────────────────

test('GET /extension/forecast returns 200 with forecast data', async () => {
  mockBrain.forecast.mockResolvedValue({ days: 7, predictions: [{ date: '2026-05-30', revenue: 1200 }] });
  const app = makeApp();
  const res = await request(app)
    .get(`/api/v1/restaurants/${RID}/brain/extension/forecast`)
    .set('x-test-rid', RID);
  expect(res.status).toBe(200);
  expect(res.body.days).toBe(7);
  expect(mockBrain.forecast).toHaveBeenCalledWith(RID, 7);
});

test('GET /extension/forecast passes days query param', async () => {
  mockBrain.forecast.mockResolvedValue({ days: 14, predictions: [] });
  const app = makeApp();
  const res = await request(app)
    .get(`/api/v1/restaurants/${RID}/brain/extension/forecast?days=14`)
    .set('x-test-rid', RID);
  expect(res.status).toBe(200);
  expect(mockBrain.forecast).toHaveBeenCalledWith(RID, 14);
});

test('GET /extension/forecast returns 503 when brain is down', async () => {
  mockBrain.forecast.mockResolvedValue(null);
  const app = makeApp();
  const res = await request(app)
    .get(`/api/v1/restaurants/${RID}/brain/extension/forecast`)
    .set('x-test-rid', RID);
  expect(res.status).toBe(503);
  expect(res.body.code).toBe('BRAIN_DOWN');
});

// ─── POST /extension/ask ──────────────────────────────────────────────────────

test('POST /extension/ask calls brain.ask with body + req + res', async () => {
  // brain.ask handles its own response (SSE or JSON) — mock as a no-op
  mockBrain.ask.mockImplementation((_body, _req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write('data: {"done":true}\n\n');
    res.end();
    return Promise.resolve();
  });
  const app = makeApp();
  const res = await request(app)
    .post(`/api/v1/restaurants/${RID}/brain/extension/ask`)
    .set('x-test-rid', RID)
    .send({ question: 'What is my busiest hour?' });
  expect(res.status).toBe(200);
  expect(mockBrain.ask).toHaveBeenCalledOnce();
  const [bodyArg] = mockBrain.ask.mock.calls[0];
  expect(bodyArg.question).toBe('What is my busiest hour?');
});
