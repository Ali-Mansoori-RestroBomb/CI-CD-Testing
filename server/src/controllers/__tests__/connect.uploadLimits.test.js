/**
 * H5: 100 MB total-import budget + streaming sha256
 *
 * Tests:
 *  1. Two files totalling > 100 MB → 413 IMPORT_FILE_TOO_LARGE
 *  2. One small valid file with full consent → 200 (sha256 streaming works, returns importId)
 */
import express from 'express';
import request from 'supertest';
import { vi, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Restaurant from '../../models/Restaurant.js';
import ConnectImport from '../../models/ConnectImport.js';

vi.mock('../../services/connect/runner.service.js', () => ({ runImport: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../../services/audit.service.js', () => ({ auditWrite: vi.fn() }));
vi.mock('../../middleware/auth.middleware.js', () => ({
  requireOwnerOrManager: (req, _res, next) => {
    req.user = { id: req.headers['x-test-user'] || '000000000000000000000001', restaurantId: req.headers['x-test-rid'] };
    next();
  },
  requireOwner: (req, _res, next) => {
    req.user = { id: req.headers['x-test-user'] || '000000000000000000000001', restaurantId: req.headers['x-test-rid'] };
    next();
  },
}));

import connectRoutes from '../../routes/connect.routes.js';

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
  await Restaurant.deleteMany({});
  await ConnectImport.deleteMany({});
});

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/connect', connectRoutes);
  return app;
}

async function makeConsentedRestaurant() {
  return Restaurant.create({
    name: 'Upload-limits test restaurant',
    owner: { name: 'n', email: 'up@t.c', phone: '1', passwordHash: 'h' },
    connect: {
      dpa: { acceptedAt: new Date(), version: 'v0.1', acceptedByUserId: new mongoose.Types.ObjectId() },
      minorAttestation: { acceptedAt: new Date(), version: 'v0.1', acceptedByUserId: new mongoose.Types.ObjectId() },
    },
  });
}

// ─── H5-1: combined size > 100 MB → 413 IMPORT_FILE_TOO_LARGE ────────────────
test('two files totalling >100 MB → 413 IMPORT_FILE_TOO_LARGE', async () => {
  const r = await makeConsentedRestaurant();
  const app = makeApp();
  // 60 MB each = 120 MB total, exceeds 100 MB budget
  const chunk = Buffer.alloc(60 * 1024 * 1024, 0x61); // zero-filled, fast
  const res = await request(app)
    .post('/api/v1/connect/imports')
    .set('x-test-rid', String(r._id))
    .attach('files', chunk, 'data1.csv')
    .attach('files', chunk, 'data2.csv');
  expect(res.status).toBe(413);
  expect(res.body.code).toBe('IMPORT_FILE_TOO_LARGE');
}, 30_000);

// ─── H5-2: single small file with consent → 200 (streaming sha256 works) ─────
test('small valid file with consent → 200 with importId (streaming sha256)', async () => {
  const r = await makeConsentedRestaurant();
  const app = makeApp();
  const res = await request(app)
    .post('/api/v1/connect/imports')
    .set('x-test-rid', String(r._id))
    .attach('files', Buffer.from('order_id,placed_at,total\n1,2024-01-01,100'), 'orders.csv');
  expect(res.status).toBe(200);
  expect(res.body.importId).toBeTruthy();
}, 15_000);
