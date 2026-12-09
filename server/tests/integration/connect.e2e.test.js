// server/tests/integration/connect.e2e.test.js
import express from 'express';
import request from 'supertest';
import http from 'node:http';
import { vi, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

// Mock auth middleware to inject a fixed user with x-test-rid
vi.mock('../../src/middleware/auth.middleware.js', () => ({
  requireOwnerOrManager: (req, _res, next) => {
    req.user = { id: '000000000000000000000001', restaurantId: req.headers['x-test-rid'] };
    next();
  },
  requireOwner: (req, _res, next) => {
    req.user = { id: '000000000000000000000001', restaurantId: req.headers['x-test-rid'] };
    next();
  },
}));

import connectRoutes from '../../src/routes/connect.routes.js';
import Restaurant from '../../src/models/Restaurant.js';
import Order from '../../src/models/Order.js';
import ConnectImport from '../../src/models/ConnectImport.js';
import ConnectAuditLog from '../../src/models/ConnectAuditLog.js';

let mongo;
let mockSling;
let receivedSlingRequests = [];

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());

  mockSling = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      receivedSlingRequests.push({
        path: req.url,
        method: req.method,
        body: body ? JSON.parse(body) : null,
        headers: { ...req.headers },
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ writtenAggregates: 1, droppedByKAnonymity: 0, inputOrderCount: 2 }));
    });
  });
  await new Promise((resolve) => mockSling.listen(0, resolve));
  process.env.BRAIN_URL = `http://127.0.0.1:${mockSling.address().port}`;
  process.env.BRAIN_INTERNAL_KEY = 'test-key-123';
});

afterAll(async () => {
  await new Promise((r) => mockSling.close(r));
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await Restaurant.deleteMany({});
  await Order.deleteMany({});
  await ConnectImport.deleteMany({});
  await ConnectAuditLog.deleteMany({});
  receivedSlingRequests = [];
});

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/connect', connectRoutes);
  return app;
}

function petpoojaCsv() {
  return [
    'Bill No,Date,Bill Amount,Customer Phone,Customer Name,Payment Mode,Order Type,Items',
    'PJ-1,2026-05-01 14:00:00,250.00,+919999999991,Customer A,UPI,Dine-In,Tea x 2 @ 50; Naan x 3 @ 50',
    'PJ-2,2026-05-01 19:30:00,400.00,+919999999992,Customer B,Cash,Delivery,Paneer x 1 @ 400',
    'PJ-3,2026-05-02 12:00:00,150.00,+919999999993,Customer C,Card,Dine-In,Coffee x 1 @ 150',
  ].join('\n');
}

test('full e2e: consent → import → first-pulse → audit + Mongo state', async () => {
  const restaurant = await Restaurant.create({
    name: 'Test Restaurant',
    owner: { name: 'Owner', email: 'owner@test.example', phone: '+919999999990', passwordHash: 'h' },
  });
  const rid = String(restaurant._id);
  const app = makeApp();

  await request(app).post('/api/v1/connect/consent').set('x-test-rid', rid).send({ type: 'dpa', version: 'v0.1' }).expect(200);
  await request(app).post('/api/v1/connect/consent').set('x-test-rid', rid).send({ type: 'minor_attestation', version: 'v0.1' }).expect(200);

  const uploadRes = await request(app)
    .post('/api/v1/connect/imports')
    .set('x-test-rid', rid)
    .attach('files', Buffer.from(petpoojaCsv()), 'orders_export.csv')
    .expect(200);

  const importId = uploadRes.body.importId;
  expect(importId).toBeTruthy();

  for (let i = 0; i < 50; i++) {
    const ci = await ConnectImport.findById(importId);
    if (['completed', 'completed_partial', 'failed'].includes(ci.status)) break;
    await new Promise((r) => setTimeout(r, 100));
  }

  const finalCi = await ConnectImport.findById(importId);
  expect(['completed', 'completed_partial']).toContain(finalCi.status);
  expect(finalCi.posSource).toBe('petpooja');
  expect(finalCi.counts.ordersIngested).toBe(3);

  const orders = await Order.find({ restaurantId: restaurant._id });
  expect(orders).toHaveLength(3);
  orders.forEach((o) => {
    expect(o.dataOrigin.kind).toBe('petpooja');
    expect(String(o.dataOrigin.importId)).toBe(String(importId));
  });

  const pulseRes = await request(app).get('/api/v1/connect/first-pulse').set('x-test-rid', rid).expect(200);
  expect(pulseRes.body.revenueTotal).toBe(800);
  expect(pulseRes.body.orderCount).toBe(3);

  await new Promise((r) => setTimeout(r, 200));
  const audits = await ConnectAuditLog.find({ restaurantId: restaurant._id });
  const actions = audits.map((a) => a.action).sort();
  expect(actions).toContain('consent.received');
  expect(actions).toContain('import.start');
  expect(actions).toContain('import.completed');
  expect(actions).toContain('read.first_pulse');

  const slingCall = receivedSlingRequests.find((r) => r.path?.includes('/internal/connect/aggregate'));
  expect(slingCall).toBeTruthy();
  expect(slingCall.headers['x-brain-internal-key']).toBe('test-key-123');
  expect(slingCall.body.importId).toBe(String(importId));
});
