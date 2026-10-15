import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import ChefQueueEntry from '../../../models/ChefQueueEntry.js';
import { createChefQueueStore } from '../chefQueueStore.js';
import { createChefQueue } from '../chefQueue.js';

const oid = () => String(new mongoose.Types.ObjectId());

describe('chefQueueStore (Mongo)', () => {
  let mem, store, rid, chef;
  before(async () => {
    mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mem.getUri());
    // The race guarantee IS the index; it must exist before the first write.
    await ChefQueueEntry.createIndexes();
  });
  after(async () => { await mongoose.disconnect(); await mem.stop(); });
  beforeEach(async () => {
    await ChefQueueEntry.deleteMany({});
    store = createChefQueueStore();
    rid = oid();
    chef = oid();
  });

  const entry = (orderId, extra = {}) => ({
    restaurantId: rid, chefId: chef, orderId, stationName: 'Tandoor',
    items: [{ name: 'Naan', qty: 2 }], label: 'Table 4', seq: Date.now(), enqueuedAt: new Date(), ...extra,
  });

  it('inserts once per order+station; a re-announce is a no-op', async () => {
    const o = oid();
    assert.equal(await store.insertWaiting(entry(o)), true);
    assert.equal(await store.insertWaiting(entry(o, { chefId: oid() })), false);
    const rows = await ChefQueueEntry.find({}).lean();
    assert.equal(rows.length, 1);
    assert.equal(String(rows[0].chefId), chef, 'the first chef keeps it');
  });

  it('the database refuses a second in_progress for one chef', async () => {
    await store.insertWaiting(entry(oid(), { seq: 1 }));
    await store.insertWaiting(entry(oid(), { seq: 2 }));
    const [a, b] = await store.listOpen(rid, chef);
    assert.equal(await store.markInProgress(a.id, new Date()), 'ok');
    assert.equal(await store.markInProgress(b.id, new Date()), 'taken');
    assert.equal(await store.markInProgress(a.id, new Date()), 'gone', 'already in progress is not waiting');
  });

  it('a different chef in the same store is not blocked', async () => {
    await store.insertWaiting(entry(oid()));
    await store.insertWaiting(entry(oid(), { chefId: oid() }));
    const open = await store.listOpen(rid);
    assert.equal(await store.markInProgress(open[0].id, new Date()), 'ok');
    assert.equal(await store.markInProgress(open[1].id, new Date()), 'ok');
  });

  it('closeOne closes only an open entry and returns who held it', async () => {
    const o = oid();
    await store.insertWaiting(entry(o));
    const closed = await store.closeOne({ orderId: o, stationName: 'Tandoor' }, 'done', new Date());
    assert.equal(closed.chefId, chef);
    assert.equal(closed.restaurantId, rid);
    assert.equal(closed.state, 'done');
    assert.equal(await store.closeOne({ orderId: o, stationName: 'Tandoor' }, 'done', new Date()), null);
  });

  it('closeAllForOrder closes every station of the order', async () => {
    const o = oid();
    const c2 = oid();
    await store.insertWaiting(entry(o));
    await store.insertWaiting(entry(o, { stationName: 'Desserts', chefId: c2 }));
    const closed = await store.closeAllForOrder(o, 'cancelled', new Date());
    assert.deepEqual(closed.map((c) => c.chefId).sort(), [chef, c2].sort());
    assert.equal(await ChefQueueEntry.countDocuments({ state: 'cancelled' }), 2);
  });

  it('listOpen sorts by seq and skips closed entries', async () => {
    const [o1, o2, o3] = [oid(), oid(), oid()];
    await store.insertWaiting(entry(o2, { seq: 20 }));
    await store.insertWaiting(entry(o1, { seq: 10 }));
    await store.insertWaiting(entry(o3, { seq: 30 }));
    await store.closeOne({ orderId: o3, stationName: 'Tandoor' }, 'done', new Date());
    assert.deepEqual((await store.listOpen(rid, chef)).map((e) => e.orderId), [o1, o2]);
  });

  it('a non-ObjectId order id is an error the queue swallows, not a crash', async () => {
    const errors = [];
    const queue = createChefQueue({ store, log: { error: (...a) => errors.push(a.join(' ')) } });
    assert.equal(await queue.closeOrder({ orderId: 'o1' }, 'done'), 0);
    assert.equal(await queue.closeStation({ orderId: 'o1', stationName: 'Tandoor' }, 'done'), false);
    assert.equal(errors.length, 2);
  });

  it('end to end on Mongo: enqueue, close, next moves up', async () => {
    const queue = createChefQueue({ store });
    const [o1, o2] = [oid(), oid()];
    await queue.enqueue({ restaurantId: rid, chefId: chef, orderId: o1, stationName: 'Tandoor', items: [], label: 'Table 1' });
    await queue.enqueue({ restaurantId: rid, chefId: chef, orderId: o2, stationName: 'Tandoor', items: [], label: 'Table 2' });
    assert.equal((await queue.queueFor(rid, chef)).inProgress.orderId, o1);
    await queue.closeStation({ orderId: o1, stationName: 'Tandoor' }, 'done');
    const q = await queue.queueFor(rid, chef);
    assert.equal(q.inProgress.orderId, o2);
    assert.deepEqual(q.waiting, []);
  });
});
