import express from 'express';
import request from 'supertest';
import { vi, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

// Mock auth middleware — inject req.user from a test header so each test can
// target its own seeded restaurant.
vi.mock('../../middleware/auth.middleware.js', () => ({
  requireOwnerOrManager: (req, _res, next) => {
    req.user = { id: '000000000000000000000001', restaurantId: req.headers['x-test-rid'] || req.params.rid };
    next();
  },
}));

// Mock plan gating — kioskMode feature is assumed on for these tests.
vi.mock('../../middleware/planFeatures.js', () => ({
  requireActivePlan: (_req, _res, next) => next(),
  requirePlanFeature: () => (_req, _res, next) => next(),
}));

import Restaurant from '../../models/Restaurant.js';
import kioskRoutes from '../../routes/kiosk.routes.js';

let mongo;
beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});
beforeEach(() => vi.clearAllMocks());

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/restaurants/:rid', kioskRoutes);
  return app;
}

async function seedRestaurant() {
  const email = `kiosk-${Date.now()}-${Math.random()}@example.com`;
  const r = await Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'Test Owner', email, phone: '9999999999', passwordHash: 'hashedpw' },
    plan: { tier: 'growth', isActive: true },
  });
  return r._id.toString();
}

// ─── GET /kiosk-settings ───────────────────────────────────────────────────

test('GET /kiosk-settings returns defaults with hasExitPin false and no hash', async () => {
  const rid = await seedRestaurant();
  const app = makeApp();
  const res = await request(app)
    .get(`/api/v1/restaurants/${rid}/kiosk-settings`)
    .set('x-test-rid', rid);
  expect(res.status).toBe(200);
  expect(res.body.kiosk.enabled).toBe(false);
  expect(res.body.kiosk.paymentMode).toBe('counter');
  expect(res.body.kiosk.hasExitPin).toBe(false);
  expect(res.body.kiosk.exitPinHash).toBeUndefined();
});

// ─── PATCH /kiosk-settings ──────────────────────────────────────────────────

test('PATCH stores a hashed exit pin and never returns it', async () => {
  const rid = await seedRestaurant();
  const app = makeApp();
  const res = await request(app)
    .patch(`/api/v1/restaurants/${rid}/kiosk-settings`)
    .set('x-test-rid', rid)
    .send({ enabled: true, paymentMode: 'both', exitPin: '4821' });
  expect(res.status).toBe(200);
  expect(res.body.kiosk.enabled).toBe(true);
  expect(res.body.kiosk.paymentMode).toBe('both');
  expect(res.body.kiosk.exitPinHash).toBeUndefined();
  expect(res.body.kiosk.hasExitPin).toBe(true);

  // hash actually persisted, not the raw pin
  const stored = await Restaurant.findById(rid).select('settings.kiosk.exitPinHash').lean();
  expect(stored.settings.kiosk.exitPinHash).toBeTruthy();
  expect(stored.settings.kiosk.exitPinHash).not.toBe('4821');
});

test('PATCH only updates provided fields, leaves the rest untouched', async () => {
  const rid = await seedRestaurant();
  const app = makeApp();
  await request(app)
    .patch(`/api/v1/restaurants/${rid}/kiosk-settings`)
    .set('x-test-rid', rid)
    .send({ askName: false, autoResetSeconds: 30 });
  const res = await request(app)
    .patch(`/api/v1/restaurants/${rid}/kiosk-settings`)
    .set('x-test-rid', rid)
    .send({ askPhone: false });
  expect(res.status).toBe(200);
  expect(res.body.kiosk.askPhone).toBe(false);
  // previously set fields untouched
  expect(res.body.kiosk.askName).toBe(false);
  expect(res.body.kiosk.autoResetSeconds).toBe(30);
  // untouched default
  expect(res.body.kiosk.paymentMode).toBe('counter');
});

test('PATCH rejects a non-4-digit exit pin (leaves existing pin untouched)', async () => {
  const rid = await seedRestaurant();
  const app = makeApp();
  await request(app)
    .patch(`/api/v1/restaurants/${rid}/kiosk-settings`)
    .set('x-test-rid', rid)
    .send({ exitPin: '4821' });
  const res = await request(app)
    .patch(`/api/v1/restaurants/${rid}/kiosk-settings`)
    .set('x-test-rid', rid)
    .send({ exitPin: '12' });
  expect(res.status).toBe(200);
  expect(res.body.kiosk.hasExitPin).toBe(true);

  const verify = await request(app)
    .post(`/api/v1/restaurants/${rid}/kiosk-settings/verify-pin`)
    .set('x-test-rid', rid)
    .send({ pin: '4821' });
  expect(verify.body.ok).toBe(true);
});

test('PATCH orderTypes updates nested sub-fields independently', async () => {
  const rid = await seedRestaurant();
  const app = makeApp();
  const res = await request(app)
    .patch(`/api/v1/restaurants/${rid}/kiosk-settings`)
    .set('x-test-rid', rid)
    .send({ orderTypes: { takeaway: false } });
  expect(res.status).toBe(200);
  expect(res.body.kiosk.orderTypes.takeaway).toBe(false);
  expect(res.body.kiosk.orderTypes.dineIn).toBe(true);
});

// ─── POST /kiosk-settings/verify-pin ───────────────────────────────────────

test('verify-pin returns ok:true for correct pin and ok:false for wrong pin', async () => {
  const rid = await seedRestaurant();
  const app = makeApp();
  await request(app)
    .patch(`/api/v1/restaurants/${rid}/kiosk-settings`)
    .set('x-test-rid', rid)
    .send({ exitPin: '4821' });
  const ok = await request(app)
    .post(`/api/v1/restaurants/${rid}/kiosk-settings/verify-pin`)
    .set('x-test-rid', rid)
    .send({ pin: '4821' });
  expect(ok.status).toBe(200);
  expect(ok.body.ok).toBe(true);
  const bad = await request(app)
    .post(`/api/v1/restaurants/${rid}/kiosk-settings/verify-pin`)
    .set('x-test-rid', rid)
    .send({ pin: '0000' });
  expect(bad.status).toBe(200);
  expect(bad.body.ok).toBe(false);
});

test('verify-pin returns ok:false when no pin has been set', async () => {
  const rid = await seedRestaurant();
  const app = makeApp();
  const res = await request(app)
    .post(`/api/v1/restaurants/${rid}/kiosk-settings/verify-pin`)
    .set('x-test-rid', rid)
    .send({ pin: '1234' });
  expect(res.status).toBe(200);
  expect(res.body.ok).toBe(false);
});

// ─── Schema-default hydration (Finding 1) ──────────────────────────────────

test('GET hydrates full schema defaults for a restaurant with no stored settings.kiosk', async () => {
  const rid = await seedRestaurant();
  // Simulate a restaurant that predates Task 1: strip the kiosk subdoc entirely
  // from storage so nothing is persisted for it.
  await Restaurant.collection.updateOne(
    { _id: new mongoose.Types.ObjectId(rid) },
    { $unset: { 'settings.kiosk': '' } }
  );
  const stored = await Restaurant.collection.findOne({ _id: new mongoose.Types.ObjectId(rid) });
  expect(stored.settings?.kiosk).toBeUndefined();

  const app = makeApp();
  const res = await request(app)
    .get(`/api/v1/restaurants/${rid}/kiosk-settings`)
    .set('x-test-rid', rid);
  expect(res.status).toBe(200);
  expect(res.body.kiosk.enabled).toBe(false);
  expect(res.body.kiosk.paymentMode).toBe('counter');
  expect(res.body.kiosk.orderTypes.dineIn).toBe(true);
  expect(res.body.kiosk.orderTypes.takeaway).toBe(true);
  expect(res.body.kiosk.askName).toBe(true);
  expect(res.body.kiosk.askPhone).toBe(true);
  expect(res.body.kiosk.autoResetSeconds).toBe(15);
  expect(res.body.kiosk.hasExitPin).toBe(false);
  expect(res.body.kiosk.exitPinHash).toBeUndefined();
});

// ─── Tenant isolation (Finding 2) ──────────────────────────────────────────

test('returns 403 when URL :rid differs from the caller restaurantId', async () => {
  const rid = await seedRestaurant();
  const otherRid = new mongoose.Types.ObjectId().toString();
  const app = makeApp();
  // x-test-rid pins req.user.restaurantId to `rid`, but the URL targets otherRid.
  const res = await request(app)
    .get(`/api/v1/restaurants/${otherRid}/kiosk-settings`)
    .set('x-test-rid', rid);
  expect(res.status).toBe(403);
  expect(res.body.error).toBe('Forbidden');
});
