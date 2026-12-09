import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import { patchMe } from './restaurant.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mockReqRes(restaurantId, body) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  return [{ user: { restaurantId }, body }, res, (e) => { if (e) throw e; }];
}

test('patchMe saves serviceModel sub-fields but never changes mode', async () => {
  const r = await Restaurant.create({
    name: 'S', slug: `s-${Date.now()}`, owner: { name: 'O', email: `o_${Date.now()}@t.co`, phone: '9990003333', passwordHash: 'x' },
    settings: { serviceModel: { mode: 'table_service' } },
  });
  const [req, res, next] = mockReqRes(String(r._id), {
    settings: { serviceModel: { dineInLabel: 'Eat-in', seating: 'free', callBy: 'token', defaultDashboard: 'tokens', mode: 'counter_token' } },
  });
  await patchMe(req, res, next);
  const after = await Restaurant.findById(r._id).lean();
  assert.equal(after.settings.serviceModel.dineInLabel, 'Eat-in');
  assert.equal(after.settings.serviceModel.callBy, 'token');
  assert.equal(after.settings.serviceModel.mode, 'table_service'); // unchanged — superadmin-only
});
