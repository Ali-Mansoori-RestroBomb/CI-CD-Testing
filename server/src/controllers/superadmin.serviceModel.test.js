import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import { createRestaurant } from './superadmin.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mockReqRes(body) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  return [{ body, user: { id: 'x' } }, res, (e) => { if (e) throw e; }];
}

test('createRestaurant derives counter_token for a qsr store', async () => {
  const [req, res, next] = mockReqRes({
    owner: { name: 'A', email: `qsr_${Date.now()}@t.co`, phone: '9990001111' },
    restaurant: { name: 'QSR One', segment: 'qsr' },
  });
  await createRestaurant(req, res, next);
  const created = await Restaurant.findOne({ segment: 'qsr' }).lean();
  assert.equal(created.settings.serviceModel.mode, 'counter_token');
  assert.equal(created.settings.serviceModel.dineInLabel, 'Eat-in');
});

test('createRestaurant honours an explicit serviceModelMode override, deriving sub-fields from the chosen mode', async () => {
  const [req, res, next] = mockReqRes({
    owner: { name: 'B', email: `ovr_${Date.now()}@t.co`, phone: '9990002222' },
    restaurant: { name: 'Cafe CounterToken', segment: 'cafe', serviceModelMode: 'counter_token' },
  });
  await createRestaurant(req, res, next);
  const created = await Restaurant.findOne({ name: 'Cafe CounterToken' }).lean();
  assert.equal(created.settings.serviceModel.mode, 'counter_token');
  assert.equal(created.settings.serviceModel.dineInLabel, 'Eat-in');
  assert.equal(created.settings.serviceModel.defaultDashboard, 'tokens');
});
