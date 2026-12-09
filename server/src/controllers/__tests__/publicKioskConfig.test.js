import express from 'express';
import request from 'supertest';
import { test, expect, beforeAll, afterAll } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

import Restaurant from '../../models/Restaurant.js';
import { getKioskConfig } from '../public.controller.js';

let mongo;
beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

function makeApp() {
  const app = express();
  app.use(express.json());
  // Mounted directly, no auth middleware — this route is public.
  app.get('/api/v1/public/restaurants/:restaurantId/kiosk-config', getKioskConfig);
  return app;
}

async function seedRestaurant({ kioskModeFeature = true, kiosk = {} } = {}) {
  const email = `kiosk-config-${Date.now()}-${Math.random()}@example.com`;
  const r = await Restaurant.create({
    name: 'Test Kiosk Cafe',
    owner: { name: 'Test Owner', email, phone: '9999999999', passwordHash: 'hashedpw' },
    // kioskMode is only ever true via a segment plan's featureOverrides (e.g. QSR
    // Starter/Growth/Pro) — no base tier sets it true directly. Use tier: 'custom'
    // + an explicit override so both the on and off cases are unambiguous.
    plan: { tier: 'custom', isActive: true, featureOverrides: { kioskMode: kioskModeFeature } },
    settings: { kiosk: { enabled: true, ...kiosk } },
  });
  return r._id.toString();
}

test('returns kiosk config (no pin) when kiosk enabled + kioskMode plan feature on', async () => {
  const rid = await seedRestaurant({
    kioskModeFeature: true,
    kiosk: {
      paymentMode: 'both',
      orderTypes: { dineIn: true, takeaway: false },
      askName: true,
      askPhone: false,
      autoResetSeconds: 30,
      exitPinHash: 'some-bcrypt-hash',
    },
  });
  const app = makeApp();
  const res = await request(app).get(`/api/v1/public/restaurants/${rid}/kiosk-config`);
  expect(res.status).toBe(200);
  expect(res.body).toEqual({
    enabled: true,
    paymentMode: 'both',
    orderTypes: { dineIn: true, takeaway: false },
    askName: true,
    askPhone: false,
    autoResetSeconds: 30,
    restaurant: { name: 'Test Kiosk Cafe' },
  });
  expect(res.body.exitPinHash).toBeUndefined();
  expect(JSON.stringify(res.body)).not.toContain('some-bcrypt-hash');
});

test('returns enabled:false when kioskMode plan feature is off, even if settings.kiosk.enabled is true', async () => {
  const rid = await seedRestaurant({ kioskModeFeature: false, kiosk: { enabled: true, paymentMode: 'self' } });
  const app = makeApp();
  const res = await request(app).get(`/api/v1/public/restaurants/${rid}/kiosk-config`);
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ enabled: false });
});

test('returns enabled:false when settings.kiosk.enabled is false, even on a plan with kioskMode', async () => {
  const rid = await seedRestaurant({ kioskModeFeature: true, kiosk: { enabled: false } });
  const app = makeApp();
  const res = await request(app).get(`/api/v1/public/restaurants/${rid}/kiosk-config`);
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ enabled: false });
});

test('returns 404 for an unknown restaurantId', async () => {
  const app = makeApp();
  const missingId = new mongoose.Types.ObjectId().toString();
  const res = await request(app).get(`/api/v1/public/restaurants/${missingId}/kiosk-config`);
  expect(res.status).toBe(404);
  expect(res.body.error).toBeTruthy();
});

test('screenLock follows flags.kioskScreenLock, off by default', async () => {
  const off = await seedRestaurant();
  const offRes = await request(makeApp()).get(`/api/v1/public/restaurants/${off}/kiosk-config`);
  expect(offRes.body.screenLock).toBe(false);

  const on = await seedRestaurant();
  await Restaurant.updateOne({ _id: on }, { $set: { 'flags.kioskScreenLock': true } });
  const onRes = await request(makeApp()).get(`/api/v1/public/restaurants/${on}/kiosk-config`);
  expect(onRes.body.screenLock).toBe(true);
});
