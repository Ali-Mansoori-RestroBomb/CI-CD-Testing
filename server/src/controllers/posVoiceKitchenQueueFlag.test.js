import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// K1 (#174): the per-chef queue ships dark. Superadmin switches it on per store.
describe('posVoiceKitchenQueue flag', () => {
  let mongoServer, Restaurant;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  test('defaults to off', async () => {
    const r = await Restaurant.create({ name: 'X', owner: { name: 'O', email: 'kq1@b.c', phone: '1', passwordHash: 'h' }, segment: 'restro' });
    assert.equal(r.flags.posVoiceKitchenQueue, false);
  });

  test('persists when set — strict mode drops undeclared paths silently', async () => {
    const r = await Restaurant.create({ name: 'Y', owner: { name: 'O', email: 'kq2@b.c', phone: '2', passwordHash: 'h' }, segment: 'restro' });
    await Restaurant.updateOne({ _id: r._id }, { $set: { 'flags.posVoiceKitchenQueue': true } });
    assert.equal((await Restaurant.findById(r._id).lean()).flags.posVoiceKitchenQueue, true);
  });

  test('superadmin can switch it on', async () => {
    const { updateRestaurant } = await import('./superadmin.controller.js');
    const r = await Restaurant.create({ name: 'Z', owner: { name: 'O', email: 'kq3@b.c', phone: '9', passwordHash: 'h' }, segment: 'restro' });
    let body = null;
    const req = { params: { id: r._id.toString() }, body: { flags: { posVoiceKitchenQueue: true } }, user: { role: 'root' } };
    const res = { status() { return this; }, json(b) { body = b; return this; } };
    await updateRestaurant(req, res, (e) => { if (e) throw e; });
    assert.ok(body);
    assert.equal((await Restaurant.findById(r._id).lean()).flags.posVoiceKitchenQueue, true);
  });
});
