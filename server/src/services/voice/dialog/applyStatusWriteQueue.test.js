// server/src/services/voice/dialog/applyStatusWriteQueue.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import ChefQueueEntry from '../../../models/ChefQueueEntry.js';
import { applyStatusWrite } from './spine.instance.js';
import { getChefQueue, __resetChefQueue } from '../../kitchen/chefQueue.instance.js';

const oid = () => String(new mongoose.Types.ObjectId());

describe('K1 — "ho gaya" closes that station on the queue', () => {
  let mem;
  before(async () => {
    mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mem.getUri());
    await ChefQueueEntry.createIndexes();
  });
  after(async () => { await mongoose.disconnect(); await mem.stop(); });
  beforeEach(async () => { await ChefQueueEntry.deleteMany({}); __resetChefQueue(); });

  it('closes the answered station and moves that chef on, leaving the other station open', async () => {
    const [rid, chef, other, o1, o2] = [oid(), oid(), oid(), oid(), oid()];
    const q = getChefQueue();
    await q.enqueue({ restaurantId: rid, chefId: chef, orderId: o1, stationName: 'Tandoor', items: [], label: 'Table 1' });
    await q.enqueue({ restaurantId: rid, chefId: other, orderId: o1, stationName: 'Desserts', items: [], label: 'Table 1' });
    await q.enqueue({ restaurantId: rid, chefId: chef, orderId: o2, stationName: 'Tandoor', items: [], label: 'Table 2' });

    await applyStatusWrite({ intent: 'done', about: { orderId: o1, stationName: 'Tandoor' }, by: chef });

    assert.equal((await q.queueFor(rid, chef)).inProgress.orderId, o2);
    assert.equal((await q.queueFor(rid, other)).inProgress.orderId, o1, 'dessert is still cooking');
  });

  it('anything but "done" leaves the queue alone', async () => {
    const [rid, chef, o1] = [oid(), oid(), oid()];
    const q = getChefQueue();
    await q.enqueue({ restaurantId: rid, chefId: chef, orderId: o1, stationName: 'Tandoor', items: [], label: null });
    await applyStatusWrite({ intent: 'not_yet', about: { orderId: o1, stationName: 'Tandoor' } });
    assert.equal((await q.queueFor(rid, chef)).inProgress.orderId, o1);
  });
});
