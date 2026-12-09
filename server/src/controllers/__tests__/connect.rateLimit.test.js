/**
 * H4: import-route rate limiting — 5 imports/hour per restaurant
 *
 * Tests:
 *  1. First 5 uploads for the same restaurant → all non-429
 *  2. 6th upload for the same restaurant → 429 IMPORT_RATE_LIMITED
 *
 * The express-rate-limit store is in-memory and module-level. Vitest
 * isolates modules per test file, so the counter starts at 0 here.
 */
import express from 'express';
import request from 'supertest';
import { vi, test, expect, beforeAll, afterAll } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Restaurant from '../../models/Restaurant.js';
import ConnectImport from '../../models/ConnectImport.js';

vi.mock('../../services/connect/runner.service.js', () => ({ runImport: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../../services/audit.service.js', () => ({ auditWrite: vi.fn() }));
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

import connectRoutes from '../../routes/connect.routes.js';

let mongo;
let rid;
let app;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());

  const r = await Restaurant.create({
    name: 'Rate-limit test restaurant',
    owner: { name: 'n', email: 'rl@t.c', phone: '1', passwordHash: 'h' },
    connect: {
      dpa: { acceptedAt: new Date(), version: 'v0.1', acceptedByUserId: new mongoose.Types.ObjectId() },
      minorAttestation: { acceptedAt: new Date(), version: 'v0.1', acceptedByUserId: new mongoose.Types.ObjectId() },
    },
  });
  rid = String(r._id);

  // Build app once; the rate-limiter is module-level so the counter is shared
  // across all supertest calls within this file — exactly what we want to test.
  const a = express();
  a.use(express.json());
  a.use('/api/v1/connect', connectRoutes);
  app = a;
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

// ─── H4: 5 allowed + 6th blocked ─────────────────────────────────────────────
test('first 5 uploads allowed, 6th → 429 IMPORT_RATE_LIMITED', async () => {
  const smallFile = Buffer.from('order_id,placed_at,total\n1,2024-01-01,100');
  const statuses = [];

  for (let i = 0; i < 6; i++) {
    // Use unique filenames so duplicate-SHA check doesn't short-circuit
    const res = await request(app)
      .post('/api/v1/connect/imports')
      .set('x-test-rid', rid)
      .attach('files', smallFile, `orders-${i}.csv`);
    statuses.push(res.status);
    if (res.status === 429) {
      expect(res.body.code).toBe('IMPORT_RATE_LIMITED');
    }
  }

  // First 5 must be non-429
  for (let i = 0; i < 5; i++) {
    expect(statuses[i], `request ${i + 1} should not be rate-limited`).not.toBe(429);
  }
  // 6th must be 429
  expect(statuses[5]).toBe(429);
}, 30_000);
