import express from 'express';
import request from 'supertest';
import { test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

import Restaurant from '../../models/Restaurant.js';
import { patchMe } from '../restaurant.controller.js';
import { getKioskConfig, getPublicMenu } from '../public.controller.js';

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
    name: 'Exp Cafe',
    owner: { name: 'O', email: `e-${Date.now()}-${Math.random()}@x.com`, phone: '9999999999', passwordHash: 'h' },
    plan: { tier: 'custom', isActive: true, featureOverrides: { kioskMode: true } },
    settings: { kiosk: { enabled: true } },
  });
  rid = r._id.toString();
});

function ownerApp() {
  const a = express();
  a.use(express.json());
  a.use((req, _res, next) => { req.user = { restaurantId: rid, role: 'owner' }; next(); });
  a.patch('/api/v1/restaurants/me', patchMe);
  return a;
}
function publicApp() {
  const a = express();
  a.use(express.json());
  a.get('/api/v1/public/restaurants/:restaurantId/kiosk-config', getKioskConfig);
  a.get('/api/v1/public/restaurants/:restaurantId/menu', getPublicMenu);
  return a;
}

test('patchMe stores a valid experience', async () => {
  const res = await request(ownerApp()).patch('/api/v1/restaurants/me')
    .send({ settings: { selfOrderQr: { experience: 'kiosk' } } });
  expect(res.status).toBe(200);
  const r = await Restaurant.findById(rid).lean();
  expect(r.settings.selfOrderQr.experience).toBe('kiosk');
});

test('patchMe ignores an invalid experience (keeps default standard)', async () => {
  await request(ownerApp()).patch('/api/v1/restaurants/me')
    .send({ settings: { selfOrderQr: { experience: 'hologram' } } });
  const r = await Restaurant.findById(rid).lean();
  expect(r.settings.selfOrderQr.experience).toBe('standard');
});

test('kiosk-config exposes selfOrderExperience', async () => {
  await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.selfOrderQr.experience': 'kiosk' } });
  const res = await request(publicApp()).get(`/api/v1/public/restaurants/${rid}/kiosk-config`);
  expect(res.status).toBe(200);
  expect(res.body.selfOrderExperience).toBe('kiosk');
});
