// server/src/controllers/settingsCharges.test.js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('patchMe charges + billLayout', () => {
  let mongoServer, Restaurant, patchMe;
  before(async () => { mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } }); await mongoose.connect(mongoServer.getUri()); Restaurant = (await import('../models/Restaurant.js')).default; ({ patchMe } = await import('./restaurant.controller.js')); });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Restaurant.deleteMany({}); });
  function res() { return { code: 200, body: null, status(c){this.code=c;return this;}, json(b){this.body=b;return this;} }; }

  test('saves a valid preset charge + billLayout toggle', async () => {
    const r = await Restaurant.create({ name: 'R', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe' });
    const req = { user: { restaurantId: r._id.toString() }, body: { settings: { charges: [{ name: 'Container', type: 'flat', value: 10, autoApplyTo: 'takeaway' }], billLayout: { showCharges: false } } } };
    await patchMe(req, res(), (e) => { if (e) throw e; });
    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal(fresh.settings.charges[0].name, 'Container');
    assert.equal(fresh.settings.charges[0].type, 'flat');
    assert.equal(fresh.settings.billLayout.showCharges, false);
  });
  test('drops an invalid charge type', async () => {
    const r = await Restaurant.create({ name: 'R2', owner: { name: 'O', email: 'o2@x.c', phone: '2', passwordHash: 'h' }, segment: 'cafe' });
    const req = { user: { restaurantId: r._id.toString() }, body: { settings: { charges: [{ name: 'Bad', type: 'bogus', value: 5 }] } } };
    await patchMe(req, res(), (e) => { if (e) throw e; });
    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal((fresh.settings.charges || []).length, 0);
  });
  test('saves a slab preset with its slabs sorted, numbers only', async () => {
    const r = await Restaurant.create({ name: 'R3', owner: { name: 'O', email: 'o3@x.c', phone: '3', passwordHash: 'h' }, segment: 'cafe' });
    const req = { user: { restaurantId: r._id.toString() }, body: { settings: { charges: [{
      name: 'Packaging', type: 'slab', autoApplyTo: 'takeaway',
      slabs: [{ upTo: '150', amount: 15 }, { upTo: 100, amount: '10' }, { upTo: 'x', amount: 5 }],
    }] } } };
    await patchMe(req, res(), (e) => { if (e) throw e; });
    const c = (await Restaurant.findById(r._id).lean()).settings.charges[0];
    assert.equal(c.type, 'slab');
    assert.equal(c.value, 0);
    assert.deepEqual(c.slabs, [{ upTo: 100, amount: 10 }, { upTo: 150, amount: 15 }]);
  });
  test('a slab preset with no usable slabs is dropped', async () => {
    const r = await Restaurant.create({ name: 'R4', owner: { name: 'O', email: 'o4@x.c', phone: '4', passwordHash: 'h' }, segment: 'cafe' });
    const req = { user: { restaurantId: r._id.toString() }, body: { settings: { charges: [{ name: 'Packaging', type: 'slab', slabs: [] }] } } };
    await patchMe(req, res(), (e) => { if (e) throw e; });
    assert.equal(((await Restaurant.findById(r._id).lean()).settings.charges || []).length, 0);
  });
});
