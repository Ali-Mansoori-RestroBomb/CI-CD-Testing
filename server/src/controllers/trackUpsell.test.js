import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, UpsellEvent, ctrl;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'trackUpsellTest' });
  Restaurant = (await import('../models/Restaurant.js')).default;
  UpsellEvent = (await import('../models/UpsellEvent.js')).default;
  ctrl = await import('./public.controller.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

const RID = new mongoose.Types.ObjectId();

beforeEach(async () => {
  await UpsellEvent.deleteMany({});
  await Restaurant.collection.deleteMany({});
  await Restaurant.collection.insertOne({ _id: RID, name: 'Sip & Kush' });
});

const res = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
  end() { return this; },
});

async function track(body) {
  const r = res();
  await ctrl.trackUpsell({ params: { restaurantId: String(RID) }, body }, r, (e) => { throw e; });
  return r;
}

describe('trackUpsell', () => {
  it('stores the canonical types', async () => {
    for (const type of ['shown', 'accepted', 'dismissed']) assert.equal((await track({ type })).statusCode, 204);
    assert.deepEqual((await UpsellEvent.find().lean()).map((e) => e.type).sort(), ['accepted', 'dismissed', 'shown']);
  });

  it("maps the Fast POS's old impression/conversion names instead of refusing them", async () => {
    assert.equal((await track({ type: 'impression', source: 'pairing' })).statusCode, 204);
    assert.equal((await track({ type: 'conversion', source: 'pairing' })).statusCode, 204);
    assert.deepEqual((await UpsellEvent.find().lean()).map((e) => e.type).sort(), ['accepted', 'shown']);
  });

  it('still refuses a missing or unknown type', async () => {
    assert.equal((await track({})).statusCode, 400);
    assert.equal((await track({ type: 'clicked' })).statusCode, 400);
    assert.equal(await UpsellEvent.countDocuments(), 0);
  });
});
