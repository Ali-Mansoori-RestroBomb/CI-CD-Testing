import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('spotMapOrdering flag', () => {
  let mongoServer, Restaurant;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  test('flag defaults to false when unset', async () => {
    const r = await Restaurant.create({ name: 'X', owner: { name: 'O', email: 'a@b.c', phone: '1', passwordHash: 'h' }, segment: 'restro' });
    assert.equal(r.flags.spotMapOrdering, false);
  });
  test('flag can be set true at creation', async () => {
    const r = await Restaurant.create({ name: 'Y', owner: { name: 'O', email: 'd@b.c', phone: '2', passwordHash: 'h' }, segment: 'cafe', flags: { spotMapOrdering: true } });
    assert.equal(r.flags.spotMapOrdering, true);
  });
  test('updateRestaurant persists a whitelisted flag', async () => {
    const { updateRestaurant } = await import('./superadmin.controller.js');
    const r = await Restaurant.create({ name: 'Z', owner: { name: 'O', email: 'z@b.c', phone: '9', passwordHash: 'h' }, segment: 'cafe' });
    let body = null;
    const req = { params: { id: r._id.toString() }, body: { flags: { spotMapOrdering: true, hackerKey: true } }, user: { role: 'root' } };
    const res = { status() { return this; }, json(b) { body = b; return this; } };
    await updateRestaurant(req, res, (e) => { if (e) throw e; });
    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal(fresh.flags.spotMapOrdering, true);
    assert.equal(fresh.flags.hackerKey, undefined); // non-whitelisted dropped
  });
});
