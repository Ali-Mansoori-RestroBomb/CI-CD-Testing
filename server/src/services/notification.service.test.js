import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem;

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  const { default: Notification } = await import('../models/Notification.js');
  // Ensure all schema indexes (including the unique partial index) are in place
  // before any test runs. Mongoose autoIndex is async; without this the index may
  // not exist yet when the first test fires.
  await Notification.createIndexes();
});

after(async () => {
  await mongoose.disconnect();
  await mem.stop();
});

beforeEach(async () => {
  for (const coll of Object.values(mongoose.connection.collections)) {
    await coll.deleteMany({});
  }
});

function makeFakeIo() {
  const calls = [];
  const io = { to: () => ({ emit: (...a) => calls.push(a) }) };
  return { io, calls };
}

const RID = new mongoose.Types.ObjectId();
const REF_ID = new mongoose.Types.ObjectId();

describe('notification.service', () => {
  it('createNotification inserts doc and emits notification:new', async () => {
    const { createNotification } = await import('./notification.service.js');
    const { io, calls } = makeFakeIo();

    const doc = await createNotification(io, {
      restaurantId: RID,
      type: 'low_stock',
      title: 'Milk running low',
      severity: 'warning',
    });

    const Notification = mongoose.model('Notification');
    const count = await Notification.countDocuments({ restaurantId: RID });
    assert.equal(count, 1, 'should have 1 doc in DB');
    assert.equal(doc.type, 'low_stock');
    assert.equal(calls.length, 1, 'should have emitted once');
    assert.equal(calls[0][0], 'notification:new', 'event name should be notification:new');
  });

  it('createNotification dedupes: same {type, refId} open → returns existing, no new doc', async () => {
    const { createNotification } = await import('./notification.service.js');
    const { io, calls } = makeFakeIo();

    const first = await createNotification(io, {
      restaurantId: RID,
      type: 'low_stock',
      title: 'Milk low',
      refType: 'ingredient',
      refId: REF_ID,
    });

    const second = await createNotification(io, {
      restaurantId: RID,
      type: 'low_stock',
      title: 'Milk still low',
      refType: 'ingredient',
      refId: REF_ID,
    });

    const Notification = mongoose.model('Notification');
    const count = await Notification.countDocuments({ restaurantId: RID });
    assert.equal(count, 1, 'should still be only 1 doc in DB (deduped)');
    assert.equal(String(second._id), String(first._id), 'should return the same doc');
    assert.equal(calls.length, 1, 'should only emit once (no emit for dedupe)');
  });

  it('resolveByRef: sets status to resolved, emits notification:updated, returns count 1', async () => {
    const { createNotification, resolveByRef } = await import('./notification.service.js');
    const { io: io1 } = makeFakeIo();
    const { io: io2, calls } = makeFakeIo();

    await createNotification(io1, {
      restaurantId: RID,
      type: 'low_stock',
      title: 'Milk low',
      refType: 'ingredient',
      refId: REF_ID,
    });

    const count = await resolveByRef(io2, { restaurantId: RID, type: 'low_stock', refId: REF_ID });
    assert.equal(count, 1, 'resolveByRef should return 1 modified doc');

    const Notification = mongoose.model('Notification');
    const doc = await Notification.findOne({ restaurantId: RID, refId: REF_ID });
    assert.equal(doc.status, 'resolved', 'doc status should be resolved');
    assert.equal(calls.length, 1, 'should emit once');
    assert.equal(calls[0][0], 'notification:updated', 'event should be notification:updated');
    assert.equal(calls[0][1].status, 'resolved');
  });

  it('createNotification: unique-index blocks duplicate insert; 11000 backstop returns existing open doc', async () => {
    const { createNotification } = await import('./notification.service.js');
    const Notification = mongoose.model('Notification');

    // Step 1: insert a notification directly, bypassing createNotification's findOne guard.
    // This simulates the first writer in a race winning the create.
    const inserted = await Notification.create({
      restaurantId: RID,
      type: 'low_stock',
      title: 'Milk low (direct insert)',
      refType: 'ingredient',
      refId: REF_ID,
      lastAlertedAt: new Date(),
    });

    // Step 2: a second direct insert with the same key must throw 11000 — proving the
    // unique partial index is in place and working.
    await assert.rejects(
      () => Notification.create({
        restaurantId: RID,
        type: 'low_stock',
        title: 'Milk low (duplicate)',
        refType: 'ingredient',
        refId: REF_ID,
        lastAlertedAt: new Date(),
      }),
      (err) => {
        assert.equal(err.code, 11000, 'unique index must fire on duplicate {restaurantId, type, refId}');
        return true;
      },
    );

    // Step 3: createNotification for the same key must return the existing doc without
    // creating a new one (fast-path findOne or 11000 catch, depending on race timing).
    const { io, calls } = makeFakeIo();
    const returned = await createNotification(io, {
      restaurantId: RID,
      type: 'low_stock',
      title: 'Milk still low',
      refType: 'ingredient',
      refId: REF_ID,
    });

    const count = await Notification.countDocuments({
      restaurantId: RID, type: 'low_stock', refId: REF_ID, status: { $ne: 'resolved' },
    });
    assert.equal(count, 1, 'only one open doc should exist after index-blocked duplicate');
    assert.equal(String(returned._id), String(inserted._id), 'createNotification should return the existing doc');
    assert.equal(calls.length, 0, 'no notification:new emit for a deduplicated call');
  });

  it('markRead: flips status to read and emits notification:updated', async () => {
    const { createNotification, markRead } = await import('./notification.service.js');
    const { io: io1 } = makeFakeIo();
    const { io: io2, calls } = makeFakeIo();

    const doc = await createNotification(io1, { restaurantId: RID, type: 'pwa_order', title: 'New order' });
    const result = await markRead(io2, doc._id, RID);

    assert.ok(result, 'markRead should return the updated doc');
    assert.equal(result.status, 'read', 'status should be read');
    assert.equal(calls.length, 1, 'should emit once');
    assert.equal(calls[0][0], 'notification:updated');
    assert.equal(calls[0][1].status, 'read');
  });

  it('markRead with a wrong restaurantId does NOT flip the notification', async () => {
    const { createNotification, markRead } = await import('./notification.service.js');
    const { io: io1 } = makeFakeIo();
    const { io: io2, calls } = makeFakeIo();

    const doc = await createNotification(io1, { restaurantId: RID, type: 'pwa_order', title: 'New order' });
    const wrongRid = new mongoose.Types.ObjectId();
    const result = await markRead(io2, doc._id, wrongRid);

    assert.equal(result, null, 'markRead with wrong restaurantId should return null');
    assert.equal(calls.length, 0, 'should not emit when no doc matched');

    const Notification = mongoose.model('Notification');
    const found = await Notification.findById(doc._id).lean();
    assert.equal(found.status, 'unread', 'notification status must remain unread');
  });

  it('markAllRead: all unread → read, emits notification:updated with all:true', async () => {
    const { createNotification, markAllRead, listNotifications } = await import('./notification.service.js');
    const { io: io1 } = makeFakeIo();
    const { io: io2, calls } = makeFakeIo();

    await createNotification(io1, { restaurantId: RID, type: 'pwa_order', title: 'Order 1' });
    await createNotification(io1, { restaurantId: RID, type: 'waiter_call', title: 'Call 1' });

    await markAllRead(io2, RID);

    const docs = await listNotifications({ restaurantId: RID });
    assert.ok(docs.every(d => d.status === 'read'), 'all docs should be read');
    assert.equal(calls.length, 1, 'should emit once for markAllRead');
    assert.equal(calls[0][0], 'notification:updated');
    assert.equal(calls[0][1].all, true);
    assert.equal(calls[0][1].status, 'read');
  });
});
