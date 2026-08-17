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
    name: 'Engage Cafe',
    owner: { name: 'O', email: `x-${Date.now()}-${Math.random()}@x.com`, phone: '9999999999', passwordHash: 'h' },
    plan: { tier: 'custom', isActive: true, featureOverrides: { kioskMode: true, loyaltyProgram: true, marketingKit: true } },
    settings: {
      kiosk: { enabled: true },
      loyalty: { enabled: true, earnPointsPer100: 5, redeemValuePerPoint: 0.5, minRedeemPoints: 50 },
      whatsappOrderAlerts: true,
    },
  });
  rid = r._id.toString();
});

function publicApp() {
  const a = express();
  a.use(express.json());
  a.get('/api/v1/public/restaurants/:restaurantId/kiosk-config', getKioskConfig);
  return a;
}

test('kiosk-config exposes engagement flags', async () => {
  const res = await request(publicApp()).get(`/api/v1/public/restaurants/${rid}/kiosk-config`);
  expect(res.status).toBe(200);
  expect(res.body.loyaltyEnabled).toBe(true);
  expect(res.body.loyaltyEarnPer100).toBe(5);
  expect(res.body.loyaltyRedeemPerPoint).toBe(0.5);
  expect(res.body.loyaltyMinRedeem).toBe(50);
  expect(res.body.whatsappAlertsEnabled).toBe(true);
  expect(res.body.marketingOptInEnabled).toBe(true);
});

test('flags off when plan/settings off', async () => {
  await Restaurant.updateOne({ _id: rid }, { $set: {
    'plan.featureOverrides': { kioskMode: true, loyaltyProgram: false, marketingKit: false },
    'settings.loyalty.enabled': false,
    'settings.whatsappOrderAlerts': false,
  } });
  const res = await request(publicApp()).get(`/api/v1/public/restaurants/${rid}/kiosk-config`);
  expect(res.body.loyaltyEnabled).toBe(false);
  expect(res.body.whatsappAlertsEnabled).toBe(false);
  expect(res.body.marketingOptInEnabled).toBe(false);
});
