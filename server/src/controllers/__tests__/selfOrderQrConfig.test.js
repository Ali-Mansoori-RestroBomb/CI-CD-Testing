import express from 'express';
import request from 'supertest';
import { test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

import Restaurant from '../../models/Restaurant.js';
import { patchMe } from '../restaurant.controller.js';
import { getKioskConfig } from '../public.controller.js';

let mongo;
let rid;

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
  const r = await Restaurant.create({
    name: 'Self Order Cafe',
    owner: { name: 'O', email: `so-${Date.now()}-${Math.random()}@x.com`, phone: '9999999999', passwordHash: 'h' },
    plan: { tier: 'custom', isActive: true, featureOverrides: { kioskMode: true } },
    settings: { kiosk: { enabled: true } },
  });
  rid = r._id.toString();
});

function ownerApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { restaurantId: rid, role: 'owner' }; next(); });
  app.patch('/api/v1/restaurants/me', patchMe);
  return app;
}
function publicApp() {
  const app = express();
  app.use(express.json());
  app.get('/api/v1/public/restaurants/:restaurantId/kiosk-config', getKioskConfig);
  return app;
}

test('patchMe stores a valid selfOrderQr.paymentMode', async () => {
  const res = await request(ownerApp())
    .patch('/api/v1/restaurants/me')
    .send({ settings: { selfOrderQr: { paymentMode: 'both' } } });
  expect(res.status).toBe(200);
  const r = await Restaurant.findById(rid).lean();
  expect(r.settings.selfOrderQr.paymentMode).toBe('both');
});

test('patchMe ignores an invalid paymentMode (keeps default counter)', async () => {
  await request(ownerApp())
    .patch('/api/v1/restaurants/me')
    .send({ settings: { selfOrderQr: { paymentMode: 'weird' } } });
  const r = await Restaurant.findById(rid).lean();
  expect(r.settings.selfOrderQr.paymentMode).toBe('counter');
});

test('kiosk-config exposes selfOrderPaymentMode', async () => {
  await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.selfOrderQr.paymentMode': 'online' } });
  const res = await request(publicApp()).get(`/api/v1/public/restaurants/${rid}/kiosk-config`);
  expect(res.status).toBe(200);
  expect(res.body.selfOrderPaymentMode).toBe('online');
});
