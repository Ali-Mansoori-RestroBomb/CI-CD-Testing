import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import { getKioskConfig } from './public.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mockReqRes(restaurantId) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  return [{ params: { restaurantId } }, res, (e) => { if (e) throw e; }];
}

test('getKioskConfig returns dineInLabel from serviceModel', async () => {
  const r = await Restaurant.create({
    name: 'K', slug: `k-${Date.now()}`, owner: { name: 'O', email: `k_${Date.now()}@t.co`, phone: '9990004444', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true, featureOverrides: { kioskMode: true } },
    settings: { kiosk: { enabled: true }, serviceModel: { dineInLabel: 'Eat-in' } },
  });
  const [req, res, next] = mockReqRes(String(r._id));
  await getKioskConfig(req, res, next);
  assert.equal(res.body.enabled, true);
  assert.equal(res.body.dineInLabel, 'Eat-in');
});
