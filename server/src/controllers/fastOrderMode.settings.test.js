import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import { patchMe } from './restaurant.controller.js';

let mongo;
before(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await Restaurant.deleteMany({}); });

function mockReqRes(restaurantId, body) {
  const req = { user: { restaurantId, id: restaurantId }, body };
  let payload, status = 200;
  const res = { status(c){ status = c; return this; }, json(p){ payload = p; return this; } };
  return { req, res, get: () => ({ status, payload }) };
}

test('fastOrderMode saves a valid value and rejects junk', async () => {
  const r = await Restaurant.create({
    name: 'Cafe',
    segment: 'cafe',
    owner: { name: 'Owner', email: 'owner@test.com', phone: '9999999999', passwordHash: 'hash' }
  });
  const { req, res, get } = mockReqRes(r._id.toString(), { settings: { fastOrderMode: 'takeaway' } });
  await patchMe(req, res, (e) => { if (e) throw e; });
  const after1 = await Restaurant.findById(r._id);
  assert.equal(after1.settings.fastOrderMode, 'takeaway');

  const { req: r2, res: s2 } = mockReqRes(r._id.toString(), { settings: { fastOrderMode: 'nonsense' } });
  await patchMe(r2, s2, (e) => { if (e) throw e; });
  const after2 = await Restaurant.findById(r._id);
  assert.equal(after2.settings.fastOrderMode, 'takeaway'); // unchanged — junk dropped
});

test('kitchen.mode saves kot_only', async () => {
  const r = await Restaurant.create({
    name: 'Cafe',
    segment: 'cafe',
    owner: { name: 'Owner', email: 'owner@test.com', phone: '9999999999', passwordHash: 'hash' }
  });
  const { req, res } = mockReqRes(r._id.toString(), { settings: { kitchen: { mode: 'kot_only' } } });
  await patchMe(req, res, (e) => { if (e) throw e; });
  const after1 = await Restaurant.findById(r._id);
  assert.equal(after1.settings.kitchen.mode, 'kot_only');
});
