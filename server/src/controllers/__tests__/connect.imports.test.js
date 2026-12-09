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
import { progressBus } from '../../services/connect/progressBus.js';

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

// ─── Task 36: GET /imports/:id/stream SSE ─────────────────────────────────────

test('SSE stream emits the current phase immediately on connect', async () => {
  await ConnectImport.deleteMany({});
  const rid = new mongoose.Types.ObjectId();
  const ci = await ConnectImport.create({ restaurantId: rid, uploadedByUserId: new mongoose.Types.ObjectId(), status: 'ingesting' });

  // Direct unit-test approach: mock req/res to verify res.write was called
  const mockRes = {
    status: 404,
    headersSent: false,
    writtenData: [],
    writeHead(code, headers) { this.status = code; },
    write(chunk) { this.writtenData.push(chunk); },
    end() {},
  };
  const mockReq = { params: { id: String(ci._id) }, user: { restaurantId: String(rid) }, on: () => {} };

  const { streamImport } = await import('../../controllers/connect.controller.js');
  await streamImport(mockReq, mockRes);

  const written = mockRes.writtenData.join('');
  expect(written).toContain('"phase":"ingesting"');
  expect(written).toContain('event: progress');
});

test('SSE stream returns 404 for foreign restaurant', async () => {
  await ConnectImport.deleteMany({});
  const ci = await ConnectImport.create({
    restaurantId: new mongoose.Types.ObjectId(),
    uploadedByUserId: new mongoose.Types.ObjectId(),
    status: 'ingesting',
  });
  const ended = { called: false };
  const mockRes = {
    statusCode: 200,
    writeHead() {},
    write() {},
    status(code) { this.statusCode = code; return this; },
    end() { ended.called = true; },
  };
  const mockReq = {
    params: { id: String(ci._id) },
    user: { restaurantId: String(new mongoose.Types.ObjectId()) },
    on: () => {},
  };

  const { streamImport } = await import('../../controllers/connect.controller.js');
  await streamImport(mockReq, mockRes);
  expect(mockRes.statusCode).toBe(404);
  expect(ended.called).toBe(true);
});

// ─── Task 37: POST /imports/:id/mapping + /confirm ────────────────────────────

test('POST /imports/:id/mapping with wrong status returns 409', async () => {
  await ConnectImport.deleteMany({});
  const rid = new mongoose.Types.ObjectId();
  const ci = await ConnectImport.create({ restaurantId: rid, uploadedByUserId: new mongoose.Types.ObjectId(), status: 'ingesting' });
  const app = makeApp();
  const res = await request(app)
    .post(`/api/v1/connect/imports/${ci._id}/mapping`)
    .set('x-test-rid', String(rid))
    .send({ mapping: { orders: { order_id: 'order_id', placed_at: 'placed_at', total: 'total' } } });
  expect(res.status).toBe(409);
  expect(res.body.code).toBe('WRONG_STATUS');
});

test('POST /imports/:id/mapping with missing required columns returns 422', async () => {
  await ConnectImport.deleteMany({});
  const rid = new mongoose.Types.ObjectId();
  const ci = await ConnectImport.create({ restaurantId: rid, uploadedByUserId: new mongoose.Types.ObjectId(), status: 'mapping' });
  const app = makeApp();
  const res = await request(app)
    .post(`/api/v1/connect/imports/${ci._id}/mapping`)
    .set('x-test-rid', String(rid))
    .send({ mapping: { orders: { col_a: 'order_id' } } }); // missing placed_at and total
  expect(res.status).toBe(422);
  expect(res.body.code).toBe('IMPORT_MAPPING_INCOMPLETE');
  expect(res.body.missing).toContain('placed_at');
});

test('POST /imports/:id/mapping with valid mapping saves and returns ok', async () => {
  await ConnectImport.deleteMany({});
  const rid = new mongoose.Types.ObjectId();
  const ci = await ConnectImport.create({ restaurantId: rid, uploadedByUserId: new mongoose.Types.ObjectId(), status: 'mapping' });
  const app = makeApp();
  const validMapping = { orders: { col_order_id: 'order_id', col_date: 'placed_at', col_total: 'total' } };
  const res = await request(app)
    .post(`/api/v1/connect/imports/${ci._id}/mapping`)
    .set('x-test-rid', String(rid))
    .send({ mapping: validMapping });
  expect(res.status).toBe(200);
  expect(res.body.ok).toBe(true);
  const updated = await ConnectImport.findById(ci._id);
  expect(updated.mapping).toBeTruthy();
});

test('POST /imports/:id/confirm on wrong status returns 409', async () => {
  await ConnectImport.deleteMany({});
  const rid = new mongoose.Types.ObjectId();
  const ci = await ConnectImport.create({ restaurantId: rid, uploadedByUserId: new mongoose.Types.ObjectId(), status: 'parsing' });
  const app = makeApp();
  const res = await request(app)
    .post(`/api/v1/connect/imports/${ci._id}/confirm`)
    .set('x-test-rid', String(rid))
    .send({});
  expect(res.status).toBe(409);
  expect(res.body.code).toBe('WRONG_STATUS');
});

test('POST /imports/:id/confirm on mapping status transitions to ingesting and calls runImport', async () => {
  await ConnectImport.deleteMany({});
  vi.clearAllMocks();
  const rid = new mongoose.Types.ObjectId();
  const ci = await ConnectImport.create({ restaurantId: rid, uploadedByUserId: new mongoose.Types.ObjectId(), status: 'mapping' });
  const app = makeApp();
  const res = await request(app)
    .post(`/api/v1/connect/imports/${ci._id}/confirm`)
    .set('x-test-rid', String(rid))
    .send({});
  expect(res.status).toBe(200);
  expect(res.body.ok).toBe(true);
  const updated = await ConnectImport.findById(ci._id);
  expect(updated.status).toBe('ingesting');
  expect(runImport).toHaveBeenCalledWith({ importId: ci._id });
});

// ─── Task 38: DELETE /imports/:id with rollback ───────────────────────────────

test('DELETE /imports/:id on terminal status returns 409', async () => {
  await ConnectImport.deleteMany({});
  const rid = new mongoose.Types.ObjectId();
  for (const status of ['completed', 'failed', 'cancelled']) {
    const ci = await ConnectImport.create({ restaurantId: rid, uploadedByUserId: new mongoose.Types.ObjectId(), status });
    const app = makeApp();
    const res = await request(app)
      .delete(`/api/v1/connect/imports/${ci._id}`)
      .set('x-test-rid', String(rid));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('WRONG_STATUS');
  }
});

test('DELETE /imports/:id on non-terminal status rolls back and cancels', async () => {
  await ConnectImport.deleteMany({});
  const rid = new mongoose.Types.ObjectId();
  const ci = await ConnectImport.create({ restaurantId: rid, uploadedByUserId: new mongoose.Types.ObjectId(), status: 'parsing' });
  const app = makeApp();
  const res = await request(app)
    .delete(`/api/v1/connect/imports/${ci._id}`)
    .set('x-test-rid', String(rid));
  expect(res.status).toBe(200);
  expect(res.body.ok).toBe(true);
  expect(res.body.status).toBe('cancelled');
  const updated = await ConnectImport.findById(ci._id);
  expect(updated.status).toBe('cancelled');
  expect(updated.cancelRequested).toBe(true);
});

test('DELETE /imports/:id on ingesting status sets cancelRequested (no rollback)', async () => {
  await ConnectImport.deleteMany({});
  const rid = new mongoose.Types.ObjectId();
  const ci = await ConnectImport.create({ restaurantId: rid, uploadedByUserId: new mongoose.Types.ObjectId(), status: 'ingesting' });
  const app = makeApp();
  const res = await request(app)
    .delete(`/api/v1/connect/imports/${ci._id}`)
    .set('x-test-rid', String(rid));
  expect(res.status).toBe(200);
  expect(res.body.ok).toBe(true);
  // status stays ingesting (runner polls cancelRequested)
  expect(res.body.status).toBe('ingesting');
  const updated = await ConnectImport.findById(ci._id);
  expect(updated.cancelRequested).toBe(true);
});

test('DELETE /imports/:id returns 404 for foreign restaurant', async () => {
  await ConnectImport.deleteMany({});
  const ci = await ConnectImport.create({
    restaurantId: new mongoose.Types.ObjectId(),
    uploadedByUserId: new mongoose.Types.ObjectId(),
    status: 'parsing',
  });
  const app = makeApp();
  const res = await request(app)
    .delete(`/api/v1/connect/imports/${ci._id}`)
    .set('x-test-rid', String(new mongoose.Types.ObjectId()));
  expect(res.status).toBe(404);
});

// ─── Edge cases ───────────────────────────────────────────────────────────────

test('POST /imports with NO files attached → 400 NO_FILES (fixed)', async () => {
  await Restaurant.deleteMany({});
  const r = await Restaurant.create({ name: 'R', owner: { name: 'n', email: 'e@t.c', phone: '1', passwordHash: 'h' } });
  const app = makeApp();
  // No .attach() call — no files
  const res = await request(app)
    .post('/api/v1/connect/imports')
    .set('x-test-rid', String(r._id))
    .set('Content-Type', 'multipart/form-data');
  expect(res.status).toBe(400);
  expect(res.body.code).toBe('NO_FILES');
});

test('POST /imports with .exe file → 400 INVALID_FILE_TYPE (multer fileFilter)', async () => {
  await Restaurant.deleteMany({});
  const r = await Restaurant.create({ name: 'R', owner: { name: 'n', email: 'ex@t.c', phone: '1', passwordHash: 'h' } });
  const app = makeApp();
  const res = await request(app)
    .post('/api/v1/connect/imports')
    .set('x-test-rid', String(r._id))
    .attach('files', Buffer.from('malicious'), 'payload.exe');
  expect(res.status).toBe(400);
  expect(res.body.code).toBe('INVALID_FILE_TYPE');
});

test('GET /imports/:id with malformed ObjectId → 404 (no 500 crash)', async () => {
  const app = makeApp();
  const res = await request(app)
    .get('/api/v1/connect/imports/not-an-id')
    .set('x-test-rid', String(new mongoose.Types.ObjectId()));
  expect(res.status).toBe(404);
});

test('POST /imports/:id/mapping for OTHER restaurant import → 404', async () => {
  await ConnectImport.deleteMany({});
  const foreignRid = new mongoose.Types.ObjectId();
  const ci = await ConnectImport.create({ restaurantId: foreignRid, uploadedByUserId: new mongoose.Types.ObjectId(), status: 'mapping' });
  const app = makeApp();
  const res = await request(app)
    .post(`/api/v1/connect/imports/${ci._id}/mapping`)
    .set('x-test-rid', String(new mongoose.Types.ObjectId())) // different restaurant
    .send({ mapping: { orders: { col_a: 'order_id', col_b: 'placed_at', col_c: 'total' } } });
  expect(res.status).toBe(404);
});

test('POST /imports/:id/confirm for OTHER restaurant import → 404', async () => {
  await ConnectImport.deleteMany({});
  const foreignRid = new mongoose.Types.ObjectId();
  const ci = await ConnectImport.create({ restaurantId: foreignRid, uploadedByUserId: new mongoose.Types.ObjectId(), status: 'mapping' });
  const app = makeApp();
  const res = await request(app)
    .post(`/api/v1/connect/imports/${ci._id}/confirm`)
    .set('x-test-rid', String(new mongoose.Types.ObjectId())) // different restaurant
    .send({});
  expect(res.status).toBe(404);
});

test('POST /imports/:id/mapping on completed import → 409 WRONG_STATUS', async () => {
  await ConnectImport.deleteMany({});
  const rid = new mongoose.Types.ObjectId();
  const ci = await ConnectImport.create({ restaurantId: rid, uploadedByUserId: new mongoose.Types.ObjectId(), status: 'completed' });
  const app = makeApp();
  const res = await request(app)
    .post(`/api/v1/connect/imports/${ci._id}/mapping`)
    .set('x-test-rid', String(rid))
    .send({ mapping: { orders: { col_a: 'order_id', col_b: 'placed_at', col_c: 'total' } } });
  expect(res.status).toBe(409);
  expect(res.body.code).toBe('WRONG_STATUS');
});

test('DELETE /imports/:id when in ingesting status → cancelRequested=true, no immediate rollback', async () => {
  await ConnectImport.deleteMany({});
  const rid = new mongoose.Types.ObjectId();
  const ci = await ConnectImport.create({ restaurantId: rid, uploadedByUserId: new mongoose.Types.ObjectId(), status: 'ingesting' });
  const app = makeApp();
  const res = await request(app)
    .delete(`/api/v1/connect/imports/${ci._id}`)
    .set('x-test-rid', String(rid));
  expect(res.status).toBe(200);
  const updated = await ConnectImport.findById(ci._id);
  expect(updated.cancelRequested).toBe(true);
  // Status stays 'ingesting' — runner checks cancelRequested and handles cleanup
  expect(updated.status).toBe('ingesting');
});

test('POST /consent with invalid type → 400 BAD_TYPE', async () => {
  const app = makeApp();
  const res = await request(app)
    .post('/api/v1/connect/consent')
    .set('x-test-rid', String(new mongoose.Types.ObjectId()))
    .send({ type: 'unknown_type', version: 'v0.1' });
  expect(res.status).toBe(400);
  expect(res.body.code).toBe('BAD_TYPE');
});

test('POST /consent without any body → 400 BAD_TYPE (type undefined not in allowed list)', async () => {
  const app = makeApp();
  const res = await request(app)
    .post('/api/v1/connect/consent')
    .set('x-test-rid', String(new mongoose.Types.ObjectId()))
    .send({});
  expect(res.status).toBe(400);
  expect(res.body.code).toBe('BAD_TYPE');
});

test('POST /grievance without body → 400 BAD_REQUEST', async () => {
  const app = makeApp();
  const res = await request(app)
    .post('/api/v1/connect/grievance')
    .set('x-test-rid', String(new mongoose.Types.ObjectId()))
    .send({});
  expect(res.status).toBe(400);
  expect(res.body.code).toBe('BAD_REQUEST');
});

test('POST /grievance cross-tenant: ticket created for AUTHENTICATED user restaurant, not body', async () => {
  await Restaurant.deleteMany({});
  const myRid = new mongoose.Types.ObjectId();
  const otherRid = new mongoose.Types.ObjectId();
  const app = makeApp();
  // x-test-rid is myRid (authenticated user); body could theoretically contain otherRid
  const res = await request(app)
    .post('/api/v1/connect/grievance')
    .set('x-test-rid', String(myRid))
    .send({ subject: 'Test', body: 'Body text', restaurantId: String(otherRid) });
  expect(res.status).toBe(200);
  const GrievanceTicket = (await import('../../models/GrievanceTicket.js')).default;
  const ticket = await GrievanceTicket.findById(res.body.ticketId);
  // Must use the authenticated restaurant, not otherRid from body
  expect(String(ticket.restaurantId)).toBe(String(myRid));
});

test('POST /telemetry with events: not-an-array → 400', async () => {
  const app = makeApp();
  const res = await request(app)
    .post('/api/v1/connect/telemetry')
    .send({ events: 'not-an-array' });
  expect(res.status).toBe(400);
});

test('POST /telemetry with 101 events → 400 (cap is 100)', async () => {
  const app = makeApp();
  const events = Array.from({ length: 101 }, (_, i) => ({ name: `e${i}`, props: {} }));
  const res = await request(app)
    .post('/api/v1/connect/telemetry')
    .send({ events });
  expect(res.status).toBe(400);
});

test('GET /sync-status with no prior imports → recent: []', async () => {
  const rid = new mongoose.Types.ObjectId();
  const app = makeApp();
  const res = await request(app)
    .get('/api/v1/connect/sync-status')
    .set('x-test-rid', String(rid));
  expect(res.status).toBe(200);
  expect(res.body.recent).toEqual([]);
});
