import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('notification visibility and dedupe', () => {
  let mongod, Notification, listNotifications, createNotification, resolveByRef, rid;
  const io = { to: () => ({ emit: () => {} }) };

  before(async () => {
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Notification = (await import('../../models/Notification.js')).default;
    ({ listNotifications, createNotification, resolveByRef } = await import('../notification.service.js'));
    // The dedupe index is what the second half of this file is about.
    await Notification.syncIndexes();
    rid = new mongoose.Types.ObjectId();
  });

  after(async () => {
    await mongoose.disconnect();
    await mongod.stop();
  });

  test("a person sees the shop-wide bells plus their own, and nobody else's", async () => {
    const ramesh = new mongoose.Types.ObjectId();
    const priya = new mongoose.Types.ObjectId();
    await Notification.create([
      { restaurantId: rid, type: 'low_stock', title: 'Shop-wide' },
      { restaurantId: rid, type: 'ops_task_assigned', title: 'For Ramesh', userId: ramesh },
      { restaurantId: rid, type: 'ops_task_flagged', title: 'For Priya', userId: priya },
    ]);

    // 3 docs, 2 people, 1 shop-wide — three different numbers.
    const mine = await listNotifications({ restaurantId: rid, userId: ramesh });
    assert.equal(mine.length, 2);
    assert.ok(mine.every((n) => n.title !== 'For Priya'));

    // A caller that passes no userId keeps the old behaviour and sees all 3 —
    // this is what stops the change breaking existing callers.
    const all = await listNotifications({ restaurantId: rid });
    assert.equal(all.length, 3);
  });

  test('a second transition on one task rings, because the first was resolved', async () => {
    const taskRid = new mongoose.Types.ObjectId();
    const taskId = new mongoose.Types.ObjectId();

    await createNotification(io, {
      restaurantId: taskRid, type: 'ops_task_assigned', title: 'Assigned',
      refType: 'ops_task', refId: taskId,
    });
    await resolveByRef(io, { restaurantId: taskRid, type: 'ops_task_assigned', refId: taskId });
    await createNotification(io, {
      restaurantId: taskRid, type: 'ops_task_submitted', title: 'Submitted',
      refType: 'ops_task', refId: taskId,
    });

    const open = await listNotifications({ restaurantId: taskRid });
    assert.equal(open.length, 1, 'only the submitted bell is still open');
    assert.equal(open[0].title, 'Submitted');
  });

  test('without resolving first, the dedupe index swallows the repeat', async () => {
    // The failure mode this design has to avoid, asserted directly so the
    // resolveByRef calls in the controller are known to be load-bearing
    // rather than decorative.
    const taskRid = new mongoose.Types.ObjectId();
    const taskId = new mongoose.Types.ObjectId();
    const first = await createNotification(io, {
      restaurantId: taskRid, type: 'ops_task_assigned', title: 'First',
      refType: 'ops_task', refId: taskId,
    });
    const second = await createNotification(io, {
      restaurantId: taskRid, type: 'ops_task_assigned', title: 'Second',
      refType: 'ops_task', refId: taskId,
    });
    assert.equal(String(second._id), String(first._id), 'the repeat returns the existing doc');
    assert.equal(second.title, 'First', 'and the new title never lands');
  });
});
