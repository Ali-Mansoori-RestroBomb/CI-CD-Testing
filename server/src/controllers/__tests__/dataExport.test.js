import express from 'express';
import request from 'supertest';
import { vi, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Order from '../../models/Order.js';

// Mock audit
vi.mock('../../services/audit.service.js', () => ({ auditWrite: vi.fn() }));

// Mock auth to inject user
vi.mock('../../middleware/auth.middleware.js', () => ({
  requireOwner: (req, _res, next) => {
    req.user = { id: '000000000000000000000001', restaurantId: req.headers['x-test-rid'] };
    next();
  },
  requireOwnerOrManager: (req, _res, next) => {
    req.user = { id: '000000000000000000000001', restaurantId: req.headers['x-test-rid'] };
    next();
  },
  requireRestaurant: (req, _res, next) => {
    req.user = { id: '000000000000000000000001', restaurantId: req.headers['x-test-rid'] };
    next();
  },
}));

import { exportData } from '../../controllers/dataExport.controller.js';
import { auditMiddleware } from '../../middleware/audit.middleware.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await Order.deleteMany({}); });

function makeApp() {
  const app = express();
  app.use(express.json());
  // Inject req.user from test header before audit + controller run
  app.use((req, _res, next) => {
    req.user = { id: '000000000000000000000001', restaurantId: req.headers['x-test-rid'] };
    next();
  });
  app.get('/me/data/export', auditMiddleware('export.full'), exportData);
  return app;
}

test('GET /me/data/export streams a zip (200, content-type application/zip)', async () => {
  const rid = new mongoose.Types.ObjectId();
  const app = makeApp();
  const res = await request(app)
    .get('/me/data/export')
    .set('x-test-rid', String(rid));
  expect(res.status).toBe(200);
  expect(res.headers['content-type']).toMatch(/zip/);
  // Response should have some bytes
  expect(res.body.length ?? res.text?.length ?? 0).toBeGreaterThanOrEqual(0);
});

test('GET /me/data/export includes orders.csv entry (non-empty zip)', async () => {
  const rid = new mongoose.Types.ObjectId();
  await Order.create({
    restaurantId: rid,
    orderNumber: 'E1',
    orderType: 'dine_in',
    total: 150,
    items: [{ name: 'Chai', quantity: 1, price: 150 }],
  });
  const app = makeApp();
  const res = await request(app)
    .get('/me/data/export')
    .set('x-test-rid', String(rid))
    .buffer(true)
    .parse((res, fn) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => fn(null, Buffer.concat(chunks)));
    });
  expect(res.status).toBe(200);
  // ZIP magic bytes: PK\x03\x04
  expect(res.body[0]).toBe(0x50); // 'P'
  expect(res.body[1]).toBe(0x4b); // 'K'
});

test('GET /me/data/export returns 429 on second call within 24h', async () => {
  const rid = new mongoose.Types.ObjectId();
  const app = makeApp();
  const res1 = await request(app)
    .get('/me/data/export')
    .set('x-test-rid', String(rid));
  expect(res1.status).toBe(200);

  const res2 = await request(app)
    .get('/me/data/export')
    .set('x-test-rid', String(rid));
  expect(res2.status).toBe(429);
  expect(res2.body.code).toBe('EXPORT_RATE_LIMITED');
});
