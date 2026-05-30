/**
 * Cross-tenant security test for /brain/extension/* endpoints.
 * Verifies that an authenticated owner/manager cannot access another
 * restaurant's brain data by changing the :rid param in the URL (C1 audit finding).
 */

import express from 'express';
import request from 'supertest';
import { vi, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

// Mock audit
vi.mock('../../services/audit.service.js', () => ({ auditWrite: vi.fn() }));

// Mock auth middleware — user is always fixed to RESTAURANT_A's ID.
// requireOwnerOrManager verifies role + restaurantId presence but does NOT
// compare req.user.restaurantId to the URL :rid param — that is the bug.
vi.mock('../../middleware/auth.middleware.js', () => ({
  requireOwnerOrManager: (req, _res, next) => {
    req.user = {
      id: '000000000000000000000001',
      role: 'owner',
      restaurantId: RESTAURANT_A, // always restaurant A
    };
    next();
  },
}));

// Two distinct restaurant IDs
const RESTAURANT_A = new mongoose.Types.ObjectId().toString();
const RESTAURANT_B = new mongoose.Types.ObjectId().toString();

// Mock brain client — succeeds for any rid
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
beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});
beforeEach(() => {
  vi.clearAllMocks();
  mockBrain.pulse.mockResolvedValue({ revenue: 9999 });
  mockBrain.forecast.mockResolvedValue({ days: 7, predictions: [] });
  mockBrain.inventoryAlerts.mockResolvedValue({ alerts: [] });
});

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/restaurants/:rid/brain', brainExtensionRoutes);
  return app;
}

// ─── Cross-tenant: accessing RESTAURANT_B as RESTAURANT_A owner ───────────────

test('GET /extension/pulse with a foreign rid returns 403 (cross-tenant leak)', async () => {
  const app = makeApp();
  // user is authed as RESTAURANT_A owner, but requests RESTAURANT_B's pulse
  const res = await request(app)
    .get(`/api/v1/restaurants/${RESTAURANT_B}/brain/extension/pulse`);
  expect(res.status).toBe(403);
  expect(res.body.code).toBe('FORBIDDEN');
  // brain client must NOT have been called — we should short-circuit before proxying
  expect(mockBrain.pulse).not.toHaveBeenCalled();
});

test('GET /extension/forecast with a foreign rid returns 403 (cross-tenant leak)', async () => {
  const app = makeApp();
  const res = await request(app)
    .get(`/api/v1/restaurants/${RESTAURANT_B}/brain/extension/forecast?days=7`);
  expect(res.status).toBe(403);
  expect(res.body.code).toBe('FORBIDDEN');
  expect(mockBrain.forecast).not.toHaveBeenCalled();
});

// ─── Happy path: accessing own restaurant ─────────────────────────────────────

test('GET /extension/pulse with own rid returns 200', async () => {
  const app = makeApp();
  // user is RESTAURANT_A owner requesting RESTAURANT_A's pulse — should succeed
  const res = await request(app)
    .get(`/api/v1/restaurants/${RESTAURANT_A}/brain/extension/pulse`);
  expect(res.status).toBe(200);
  expect(res.body.revenue).toBe(9999);
  expect(mockBrain.pulse).toHaveBeenCalledWith(RESTAURANT_A);
});

test('GET /extension/forecast with own rid returns 200', async () => {
  const app = makeApp();
  const res = await request(app)
    .get(`/api/v1/restaurants/${RESTAURANT_A}/brain/extension/forecast?days=7`);
  expect(res.status).toBe(200);
  expect(mockBrain.forecast).toHaveBeenCalledWith(RESTAURANT_A, 7);
});
