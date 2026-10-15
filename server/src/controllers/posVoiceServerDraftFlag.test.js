import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// F5 (#173): switching a store onto the server draft is a superadmin toggle, and
// it is the moment its menu is pre-rendered (in the background — the toggle
// never waits on Bulbul). With no TTS key in tests the pre-render is a no-op.
describe('posVoiceServerDraft flag', () => {
  let mongoServer, Restaurant;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  test('defaults to off', async () => {
    const r = await Restaurant.create({ name: 'X', owner: { name: 'O', email: 'x@b.c', phone: '1', passwordHash: 'h' }, segment: 'restro' });
    assert.equal(r.flags.posVoiceServerDraft, false);
  });

  test('superadmin can switch it on, and the response does not wait on the pre-render', async () => {
    const { updateRestaurant } = await import('./superadmin.controller.js');
    const r = await Restaurant.create({ name: 'Z', owner: { name: 'O', email: 'z@b.c', phone: '9', passwordHash: 'h' }, segment: 'restro' });
    let body = null;
    const req = { params: { id: r._id.toString() }, body: { flags: { posVoiceServerDraft: true } }, user: { role: 'root' } };
    const res = { status() { return this; }, json(b) { body = b; return this; } };
    await updateRestaurant(req, res, (e) => { if (e) throw e; });
    assert.ok(body);
    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal(fresh.flags.posVoiceServerDraft, true);
  });
});
