import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

function fakeRes() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}

describe('masterRegister.controller', () => {
  let mongod, Restaurant, ctrl, rid;
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ctrl = await import('./masterRegister.controller.js');
    const r = await Restaurant.create({ name: 'Cafe', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' } });
    rid = String(r._id);
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  test('rejects a foreign restaurantId with 403', async () => {
    const res = fakeRes();
    await ctrl.getMasterRegister({ params: { restaurantId: rid }, query: { month: '2026-07' }, user: { restaurantId: new mongoose.Types.ObjectId().toString() } }, res, () => {});
    assert.equal(res.statusCode, 403);
  });

  test('rejects a malformed month with 400', async () => {
    const res = fakeRes();
    await ctrl.getMasterRegister({ params: { restaurantId: rid }, query: { month: 'July-2026' }, user: { restaurantId: rid } }, res, () => {});
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /YYYY-MM/);
  });

  test('returns the ledger for a valid month', async () => {
    const res = fakeRes();
    await ctrl.getMasterRegister({ params: { restaurantId: rid }, query: { month: '2026-06' }, user: { restaurantId: rid } }, res, () => {});
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.month, '2026-06');
    assert.equal(res.body.days.length, 30);
    assert.ok(res.body.statement);
  });
});
