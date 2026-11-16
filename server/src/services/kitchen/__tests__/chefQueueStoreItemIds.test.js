import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import ChefQueueEntry from '../../../models/ChefQueueEntry.js';
import { createChefQueueStore } from '../chefQueueStore.js';

const oid = () => String(new mongoose.Types.ObjectId());
const row = (extra = {}) => ({
  restaurantId: oid(), chefId: oid(), orderId: oid(), stationName: 'Tandoor',
  items: [{ name: 'Naan', qty: 1 }], label: 'Table 4', seq: Date.now(), enqueuedAt: new Date(), ...extra,
});

describe('K2 — chef queue store carries itemIds', () => {
  let mem;
  before(async () => {
    mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mem.getUri());
    await ChefQueueEntry.init();
  });
  after(async () => { await mongoose.disconnect(); await mem.stop(); });

  it('stores and reads back menu item ids as strings', async () => {
    const store = createChefQueueStore();
    const m1 = oid();
    const m2 = oid();
    const e = row({ itemIds: [m1, m2] });
    assert.equal(await store.insertWaiting(e), true);
    const got = await store.findFirstWaiting(e.restaurantId, e.chefId);
    assert.deepEqual(got.itemIds, [m1, m2]);
  });

  it('drops ids that are not ObjectIds instead of failing the insert', async () => {
    const store = createChefQueueStore();
    const m1 = oid();
    const e = row({ itemIds: ['i1', 'abcdefghijkl', m1] });
    assert.equal(await store.insertWaiting(e), true);
    const got = await store.findFirstWaiting(e.restaurantId, e.chefId);
    assert.deepEqual(got.itemIds, [m1]);
  });

  it('an entry written without itemIds (pre-K2) reads back as []', async () => {
    const store = createChefQueueStore();
    const e = row();
    await ChefQueueEntry.collection.insertOne({
      restaurantId: new mongoose.Types.ObjectId(e.restaurantId), chefId: new mongoose.Types.ObjectId(e.chefId),
      orderId: new mongoose.Types.ObjectId(e.orderId), stationName: 'Tandoor', items: [], label: null,
      state: 'waiting', seq: e.seq, enqueuedAt: e.enqueuedAt, startedAt: null, closedAt: null,
    });
    const got = await store.findFirstWaiting(e.restaurantId, e.chefId);
    assert.deepEqual(got.itemIds, []);
  });
});
