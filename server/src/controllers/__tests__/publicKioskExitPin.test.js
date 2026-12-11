import express from 'express';
import request from 'supertest';
import { test, expect, beforeAll, afterAll } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

import Restaurant from '../../models/Restaurant.js';
import { verifyKioskExitPin } from '../public.controller.js';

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
  // Mounted directly, no auth middleware — the kiosk tablet is unauthenticated.
  app.post('/api/v1/public/restaurants/:restaurantId/kiosk/verify-exit-pin', verifyKioskExitPin);
  return app;
}

async function seedRestaurant({ exitPinHash } = {}) {
  const email = `kiosk-exitpin-${Date.now()}-${Math.random()}@example.com`;
  const r = await Restaurant.create({
    name: 'Test Kiosk Cafe',
    owner: { name: 'Test Owner', email, phone: '9999999999', passwordHash: 'hashedpw' },
    plan: { tier: 'growth', isActive: true },
    settings: { kiosk: { enabled: true, ...(exitPinHash && { exitPinHash }) } },
  });
  return r._id.toString();
}

test('returns ok:true for the correct pin', async () => {
  const hash = bcrypt.hashSync('4821', 10);
  const rid = await seedRestaurant({ exitPinHash: hash });
  const app = makeApp();
  const res = await request(app)
    .post(`/api/v1/public/restaurants/${rid}/kiosk/verify-exit-pin`)
    .send({ pin: '4821' });
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ ok: true });
});

test('returns ok:false for a wrong pin', async () => {
  const hash = bcrypt.hashSync('4821', 10);
  const rid = await seedRestaurant({ exitPinHash: hash });
  const app = makeApp();
  const res = await request(app)
    .post(`/api/v1/public/restaurants/${rid}/kiosk/verify-exit-pin`)
    .send({ pin: '0000' });
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ ok: false });
});

test('returns ok:false when the restaurant has no exit pin set', async () => {
  const rid = await seedRestaurant();
  const app = makeApp();
  const res = await request(app)
    .post(`/api/v1/public/restaurants/${rid}/kiosk/verify-exit-pin`)
    .send({ pin: '1234' });
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ ok: false });
});

test('returns ok:false for an unknown restaurantId (never leaks existence)', async () => {
  const missingId = new mongoose.Types.ObjectId().toString();
  const app = makeApp();
  const res = await request(app)
    .post(`/api/v1/public/restaurants/${missingId}/kiosk/verify-exit-pin`)
    .send({ pin: '1234' });
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ ok: false });
});

test('never returns the pin hash in the response', async () => {
  const hash = bcrypt.hashSync('4821', 10);
  const rid = await seedRestaurant({ exitPinHash: hash });
  const app = makeApp();
  const res = await request(app)
    .post(`/api/v1/public/restaurants/${rid}/kiosk/verify-exit-pin`)
    .send({ pin: '4821' });
  expect(res.body.exitPinHash).toBeUndefined();
  expect(JSON.stringify(res.body)).not.toContain(hash);
  expect(Object.keys(res.body)).toEqual(['ok']);
});
