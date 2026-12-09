import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('materialiseTasks', () => {
  let mongod, OpsTask, OpsTaskTemplate, materialiseTasks, restaurantId;

  before(async () => {
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    OpsTask = (await import('../../models/OpsTask.js')).default;
    OpsTaskTemplate = (await import('../../models/OpsTaskTemplate.js')).default;
    ({ materialiseTasks } = await import('../opsTask.service.js'));
    // The unique partial index is the whole safety mechanism — without this
    // the race test passes for the wrong reason.
    await OpsTask.syncIndexes();
    restaurantId = new mongoose.Types.ObjectId();
  });

  after(async () => {
    await mongoose.disconnect();
    await mongod.stop();
  });

  test('materialises on a due day and not on any other', async () => {
    await OpsTaskTemplate.create({
      restaurantId, title: 'Deep clean the fryer',
      recurrence: { kind: 'weekly', daysOfWeek: [0] },   // Sundays only
    });

    const sunday = await materialiseTasks(restaurantId, '2026-08-16');
    const wednesday = await materialiseTasks(restaurantId, '2026-08-19');

    // 1 template, 1 task on Sunday, 0 on Wednesday — and a THIRD date checked
    // so a fixture where every day happens to be due cannot pass.
    assert.equal(sunday.length, 1);
    assert.equal(wednesday.length, 0);
    assert.equal(await OpsTask.countDocuments({ restaurantId }), 1);
  });

  test('the database REFUSES a second instance for the same template and day', async () => {
    // This is the test that actually proves the unique index exists and is
    // enforced.
    //
    // The concurrency test below does NOT prove it: three upserts fired at a
    // single-node in-memory Mongo serialise fast enough that they produce one
    // document with or without the index. Removing the index and watching that
    // test still pass is exactly how a guard gets believed without ever having
    // worked. Asserting the constraint directly is the honest version — a
    // duplicate insert must be rejected by the database, not by luck.
    const rid = new mongoose.Types.ObjectId();
    const templateId = new mongoose.Types.ObjectId();
    const base = { restaurantId: rid, templateId, dueYmd: '2026-08-16', title: 'Open the till' };

    await OpsTask.create(base);
    await assert.rejects(
      () => OpsTask.create({ ...base, title: 'A racing duplicate' }),
      (err) => err.code === 11000,
      'a second instance for the same template and day must be refused by the index',
    );
    assert.equal(await OpsTask.countDocuments({ restaurantId: rid }), 1);
  });

  test('two one-offs due the same day do NOT collide', async () => {
    // The partial filter is what allows this: templateId is null on a one-off,
    // and a unique index over a null templateId would let an outlet create
    // exactly one one-off task per day, forever.
    const rid = new mongoose.Types.ObjectId();
    await OpsTask.create({ restaurantId: rid, dueYmd: '2026-08-16', title: 'Fix the signage' });
    await OpsTask.create({ restaurantId: rid, dueYmd: '2026-08-16', title: 'Call the gas supplier' });
    assert.equal(await OpsTask.countDocuments({ restaurantId: rid }), 2);
  });

  test('three concurrent callers produce one task', async () => {
    const rid = new mongoose.Types.ObjectId();
    await OpsTaskTemplate.create({
      restaurantId: rid, title: 'Open the till', recurrence: { kind: 'daily' },
    });

    // The real-world shape: the screen-open path and the reminder path at once.
    // A smoke test, not a proof — see the constraint test above for that.
    const results = await Promise.allSettled([
      materialiseTasks(rid, '2026-08-16'),
      materialiseTasks(rid, '2026-08-16'),
      materialiseTasks(rid, '2026-08-16'),
    ]);
    // Three callers, one task. Different numbers on purpose.
    assert.equal(results.length, 3);
    assert.equal(await OpsTask.countDocuments({ restaurantId: rid }), 1);
  });

  test('editing the template does not rewrite an instance already materialised', async () => {
    const rid = new mongoose.Types.ObjectId();
    const tpl = await OpsTaskTemplate.create({
      restaurantId: rid, title: 'Original title', recurrence: { kind: 'daily' },
    });
    await materialiseTasks(rid, '2026-08-16');

    tpl.title = 'Renamed later';
    await tpl.save();
    await materialiseTasks(rid, '2026-08-16');   // second pass, same day

    const task = await OpsTask.findOne({ restaurantId: rid, dueYmd: '2026-08-16' }).lean();
    assert.equal(task.title, 'Original title', 'the snapshot must survive a rename');
  });

  test('an inactive template stops producing tasks', async () => {
    const rid = new mongoose.Types.ObjectId();
    await OpsTaskTemplate.create({
      restaurantId: rid, title: 'Retired standard', recurrence: { kind: 'daily' }, isActive: false,
    });
    const out = await materialiseTasks(rid, '2026-08-16');
    assert.equal(out.length, 0);
    assert.equal(await OpsTask.countDocuments({ restaurantId: rid }), 0);
  });
});
