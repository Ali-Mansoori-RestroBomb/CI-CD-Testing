// settings.cashRegister.autoDayClose rides PATCH /restaurants/me beside
// remindersEnabled. Values are read back out of Mongo, not from the response.

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import { patchMe } from './restaurant.controller.js';

let mongo;
before(async () => { mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } }); await mongoose.connect(mongo.getUri()); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await Restaurant.deleteMany({}); });

const seed = (cashRegister) => Restaurant.create({
  name: 'Cafe', segment: 'cafe',
  owner: { name: 'Owner', email: `o${Date.now()}${Math.random()}@test.com`, phone: '9999999999', passwordHash: 'hash' },
  plan: { tier: 'growth', isActive: true },
  ...(cashRegister ? { settings: { cashRegister } } : {}),
});

async function patch(id, body) {
  const req = { user: { restaurantId: id, id, role: 'owner' }, body };
  const res = {
    statusCode: 200, body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
  await patchMe(req, res, (e) => { if (e) throw e; });
  return { res, doc: await Restaurant.findById(id).lean() };
}

describe('settings.cashRegister.autoDayClose', () => {
  test('is off on a new outlet', async () => {
    const r = await seed();
    const doc = await Restaurant.findById(r._id).lean();
    assert.equal(doc.settings.cashRegister.autoDayClose, false);
  });

  test('turns on and off, leaving the other cash register settings alone', async () => {
    const r = await seed({ remindersEnabled: false, fixedFloat: 500 });
    const on = await patch(r._id.toString(), { settings: { cashRegister: { autoDayClose: true } } });
    assert.equal(on.res.statusCode, 200);
    assert.equal(on.doc.settings.cashRegister.autoDayClose, true);
    assert.equal(on.doc.settings.cashRegister.remindersEnabled, false);
    assert.equal(on.doc.settings.cashRegister.fixedFloat, 500);

    const off = await patch(r._id.toString(), { settings: { cashRegister: { autoDayClose: false } } });
    assert.equal(off.doc.settings.cashRegister.autoDayClose, false);
  });

  test('a non-boolean is ignored', async () => {
    const r = await seed({ autoDayClose: true });
    const { doc } = await patch(r._id.toString(), { settings: { cashRegister: { autoDayClose: 'no' } } });
    assert.equal(doc.settings.cashRegister.autoDayClose, true);
  });
});
