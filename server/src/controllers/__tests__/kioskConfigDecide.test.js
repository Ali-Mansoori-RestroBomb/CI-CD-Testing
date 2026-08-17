import express from 'express';
import request from 'supertest';
import { test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

import Restaurant from '../../models/Restaurant.js';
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
    name: 'Decide Cafe',
    owner: { name: 'O', email: `d-${Date.now()}-${Math.random()}@x.com`, phone: '9999999999', passwordHash: 'h' },
    plan: { tier: 'custom', isActive: true, featureOverrides: { kioskMode: true, mood: true, repeatCustomer: true } },
    settings: { kiosk: { enabled: true } },
  });
  rid = r._id.toString();
});

function publicApp() {
  const a = express();
  a.use(express.json());
  a.get('/api/v1/public/restaurants/:restaurantId/kiosk-config', getKioskConfig);
  return a;
}

test('kiosk-config exposes mood/repeat flags + presets', async () => {
  const res = await request(publicApp()).get(`/api/v1/public/restaurants/${rid}/kiosk-config`);
  expect(res.status).toBe(200);
  expect(res.body.moodEnabled).toBe(true);
  expect(res.body.repeatCustomerEnabled).toBe(true);
  expect(Array.isArray(res.body.moodPresets)).toBe(true);
  expect(res.body.moodPresets.length).toBeGreaterThan(0);
  expect(res.body.moodPresets[0]).toHaveProperty('mood');
  expect(res.body.moodPresets[0]).toHaveProperty('label');
});

test('flags reflect plan features being off', async () => {
  await Restaurant.updateOne({ _id: rid }, { $set: { 'plan.featureOverrides': { kioskMode: true, mood: false, repeatCustomer: false } } });
  const res = await request(publicApp()).get(`/api/v1/public/restaurants/${rid}/kiosk-config`);
  expect(res.body.moodEnabled).toBe(false);
  expect(res.body.repeatCustomerEnabled).toBe(false);
});
