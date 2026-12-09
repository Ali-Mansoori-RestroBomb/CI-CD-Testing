import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';
import { test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import Restaurant from '../../models/Restaurant.js';
import { getTodaySummary } from '../todayReport.controller.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await Restaurant.deleteMany({}); });

function app(restaurantId) {
  const a = express();
  a.use(express.json());
  // inject an owner of THIS restaurant (assertAccess compares req.user.restaurantId to :restaurantId)
  a.get('/r/:restaurantId/today', (req, _res, next) => { req.user = { restaurantId: String(restaurantId), role: 'owner' }; next(); }, getTodaySummary);
  return a;
}

async function makeRestaurant(tz) {
  return Restaurant.create({
    name: 'TZ Diner',
    owner: { name: 'O', email: `o-${Math.random()}@t.test`, phone: '+910000000000', passwordHash: 'x' },
    settings: tz ? { timezone: tz } : {},
  });
}

test('honors settings.timezone (regression: was reading non-existent top-level timezone → always IST)', async () => {
  const r = await makeRestaurant('America/New_York');
  const res = await request(app(r._id)).get(`/r/${r._id}/today`);
  expect(res.status).toBe(200);
  expect(res.body.timezone).toBe('America/New_York');
});

test('falls back to Asia/Kolkata when settings.timezone is unset', async () => {
  const r = await makeRestaurant(null);
  const res = await request(app(r._id)).get(`/r/${r._id}/today`);
  expect(res.status).toBe(200);
  expect(res.body.timezone).toBe('Asia/Kolkata');
});

test('?tz query param overrides settings.timezone', async () => {
  const r = await makeRestaurant('America/New_York');
  const res = await request(app(r._id)).get(`/r/${r._id}/today?tz=Europe/London`);
  expect(res.status).toBe(200);
  expect(res.body.timezone).toBe('Europe/London');
});

test('?preset=this_month returns range meta to-date', async () => {
  const r = await makeRestaurant('Asia/Kolkata');
  const res = await request(app(r._id)).get(`/r/${r._id}/today?preset=this_month`);
  expect(res.status).toBe(200);
  expect(res.body.meta.mode).toBe('range');
  expect(res.body.meta.preset).toBe('this_month');
  expect(res.body.meta.from.endsWith('-01')).toBe(true);
  expect(res.body.meta.to).toBe(res.body.meta.today);
  expect(res.body.meta.isLive).toBe(true);
});

test('custom ?from&to computes inclusive days, not live', async () => {
  const r = await makeRestaurant('Asia/Kolkata');
  const res = await request(app(r._id)).get(`/r/${r._id}/today?from=2020-01-01&to=2020-01-10`);
  expect(res.status).toBe(200);
  expect(res.body.meta.days).toBe(10);
  expect(res.body.meta.isLive).toBe(false);
});

test('rejects from>to and >92-day ranges with 400', async () => {
  const r = await makeRestaurant('Asia/Kolkata');
  expect((await request(app(r._id)).get(`/r/${r._id}/today?from=2020-02-01&to=2020-01-01`)).status).toBe(400);
  expect((await request(app(r._id)).get(`/r/${r._id}/today?from=2020-01-01&to=2020-12-31`)).status).toBe(400);
});
