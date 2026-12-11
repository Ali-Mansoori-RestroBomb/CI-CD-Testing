import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, gate;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'requirePurchasingV2Test' });
  Restaurant = (await import('../models/Restaurant.js')).default;
  gate = (await import('./requirePurchasingV2.js')).requirePurchasingV2;
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Restaurant.deleteMany({}); });

const owner = () => ({ name: 'O', email: `o-${Math.random()}@x.com`, phone: '9999999999', passwordHash: 'x' });
const res = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });

describe('requirePurchasingV2', () => {
  it('(a) refuses with 403 when the flag is off (the default)', async () => {
    const r = await Restaurant.create({ name: 'A', owner: owner(), flags: { inventoryV2: true } });
    const out = res(); let called = false;
    await gate({ params: { restaurantId: String(r._id) } }, out, () => { called = true; });
    assert.equal(called, false);
    assert.equal(out.statusCode, 403);
    assert.equal(out.body.error, 'Purchase orders are not switched on for this outlet');
  });

  it('(b) passes when the flag is on', async () => {
    const r = await Restaurant.create({ name: 'B', owner: owner(), flags: { inventoryV2: true, purchasingV2: true } });
    let called = false;
    await gate({ params: { restaurantId: String(r._id) } }, res(), () => { called = true; });
    assert.equal(called, true);
  });

  it('(c) the schema default is false', async () => {
    const r = await Restaurant.create({ name: 'C', owner: owner() });
    assert.equal(r.flags.purchasingV2, false);
  });
});
