import express from 'express';
import request from 'supertest';
import { vi, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Restaurant from '../../models/Restaurant.js';
import ConnectImport from '../../models/ConnectImport.js';

// Mock runner to avoid actually running ingest in unit tests
vi.mock('../../services/connect/runner.service.js', () => ({ runImport: vi.fn().mockResolvedValue(undefined) }));
// Mock audit (we don't care about audit in unit tests)
vi.mock('../../services/audit.service.js', () => ({ auditWrite: vi.fn() }));
// Mock auth middleware to inject a fixed user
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
import { runImport } from '../../services/connect/runner.service.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/connect', connectRoutes);
  return app;
}

// ─── Task 34: POST /imports + POST /consent ───────────────────────────────────

test('POST /imports without DPA returns 412', async () => {
  await Restaurant.deleteMany({});
  const r = await Restaurant.create({
    name: 'R',
    owner: { name: 'n', email: 'a@b.c', phone: '1', passwordHash: 'h' },
  });
  const app = makeApp();
  const res = await request(app)
    .post('/api/v1/connect/imports')
    .set('x-test-rid', String(r._id))
    .attach('files', Buffer.from('a,b\n1,2'), 'orders.csv');
  expect(res.status).toBe(412);
  expect(res.body.code).toBe('DPA_NOT_ACCEPTED');
});

test('POST /consent (dpa) marks restaurant accepted', async () => {
  await Restaurant.deleteMany({});
  const r = await Restaurant.create({ name: 'R', owner: { name: 'n', email: 'a@b.c', phone: '1', passwordHash: 'h' } });
  const app = makeApp();
  const res = await request(app)
    .post('/api/v1/connect/consent')
    .set('x-test-rid', String(r._id))
    .send({ type: 'dpa', version: 'v0.1' });
  expect(res.status).toBe(200);
  const updated = await Restaurant.findById(r._id);
  expect(updated.connect.dpa.version).toBe('v0.1');
});

// ─── Task 35: GET /imports/:id ────────────────────────────────────────────────

test('GET /imports/:id returns 404 for foreign restaurant', async () => {
  await ConnectImport.deleteMany({});
  const ci = await ConnectImport.create({
    restaurantId: new mongoose.Types.ObjectId(),
    uploadedByUserId: new mongoose.Types.ObjectId(),
    status: 'completed',
  });
  const app = makeApp();
  const res = await request(app)
    .get(`/api/v1/connect/imports/${ci._id}`)
    .set('x-test-rid', String(new mongoose.Types.ObjectId()));
  expect(res.status).toBe(404);
});

test('GET /imports/:id returns status for own restaurant', async () => {
  await ConnectImport.deleteMany({});
  const rid = new mongoose.Types.ObjectId();
  const ci = await ConnectImport.create({ restaurantId: rid, uploadedByUserId: new mongoose.Types.ObjectId(), status: 'ingesting' });
  const app = makeApp();
  const res = await request(app).get(`/api/v1/connect/imports/${ci._id}`).set('x-test-rid', String(rid));
  expect(res.status).toBe(200);
  expect(res.body.status).toBe('ingesting');
  expect(res.body.importId).toBeTruthy();
});

test('GET /imports/:id returns 404 for non-existent id', async () => {
  const app = makeApp();
  const res = await request(app)
    .get(`/api/v1/connect/imports/${new mongoose.Types.ObjectId()}`)
    .set('x-test-rid', String(new mongoose.Types.ObjectId()));
  expect(res.status).toBe(404);
});
