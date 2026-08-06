import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, mod;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'setFlagTest' });
  Restaurant = (await import('../models/Restaurant.js')).default;
  mod = await import('./set-inventory-v2-flag.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Restaurant.deleteMany({});
});

function ownerFixture() {
  return {
    name: 'Owner', email: `owner-${Date.now()}-${Math.random()}@example.com`,
    phone: '9999999999', passwordHash: 'x',
  };
}

describe('setInventoryV2Flag', () => {
  it('(a) turns the flag on and reports the previous value', async () => {
    const r = await Restaurant.create({ name: 'Sip & Kush', owner: ownerFixture() });
    const res = await mod.setInventoryV2Flag(r._id, true);
    assert.equal(res.enabled, true);
    assert.equal(res.previous, false);
    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal(fresh.flags.inventoryV2, true);
  });

  it('(b) turns it off again', async () => {
    const r = await Restaurant.create({ name: 'Sip & Kush', owner: ownerFixture(), flags: { inventoryV2: true } });
    const res = await mod.setInventoryV2Flag(r._id, false);
    assert.equal(res.enabled, false);
    assert.equal(res.previous, true);
    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal(fresh.flags.inventoryV2, false);
  });

  it('(c) throws on an unknown restaurant rather than silently doing nothing', async () => {
    await assert.rejects(
      mod.setInventoryV2Flag(new mongoose.Types.ObjectId(), true),
      /not found/i,
    );
  });
});
