import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, ChotuGoal, ChotuDay, ChotuPrefs, MAX_ACTIVE_GOALS;
const restaurantId = new mongoose.Types.ObjectId();
const oid = () => new mongoose.Types.ObjectId();
const isValidation = (e) => e instanceof mongoose.Error.ValidationError;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  ({ default: ChotuGoal, MAX_ACTIVE_GOALS } = await import('./ChotuGoal.js'));
  ChotuDay = (await import('./ChotuDay.js')).default;
  ChotuPrefs = (await import('./ChotuPrefs.js')).default;
});
after(async () => { await mongoose.disconnect(); await mongoServer?.stop(); });
beforeEach(async () => {
  await Promise.all([ChotuGoal.deleteMany({}), ChotuDay.deleteMany({}), ChotuPrefs.deleteMany({})]);
});

const goal = (o = {}) => ({
  restaurantId, createdBy: oid(), type: 'revenue', title: 'Hit 5L',
  startDay: '2026-10-01', endDay: '2026-10-31', ...o,
});

describe('Chotu goal/day/prefs models', () => {
  test('syncIndexes builds every index on all three models', async () => {
    await Promise.all([ChotuGoal, ChotuDay, ChotuPrefs].map((m) => m.syncIndexes()));
    const find = async (M, key) => (await M.collection.listIndexes().toArray())
      .find((i) => JSON.stringify(i.key) === JSON.stringify(key));
    assert.ok(await find(ChotuGoal, { restaurantId: 1, status: 1 }));
    const day = await find(ChotuDay, { restaurantId: 1, businessDay: 1 });
    assert.equal(day?.unique, true);
    assert.ok(await find(ChotuDay, { 'replies.staffId': 1 }));
    const prefs = await find(ChotuPrefs, { restaurantId: 1, staffId: 1 });
    assert.equal(prefs?.unique, true);
  });

  test('goal: rejects an unknown type', async () => {
    await assert.rejects(ChotuGoal.create(goal({ type: 'vibes' })), isValidation);
  });

  test('goal: defaults status active and progress.value 0', async () => {
    const g = await ChotuGoal.create(goal());
    assert.equal(g.status, 'active');
    assert.equal(g.progress.value, 0);
    assert.equal(g.progress.pace, null);
    assert.equal(g.target, null);
  });

  test('goal: MAX_ACTIVE_GOALS is 3', () => {
    assert.equal(MAX_ACTIVE_GOALS, 3);
  });

  test('day: rejects score 0 and 6, and 2.5', async () => {
    for (const score of [0, 6, 2.5]) {
      await assert.rejects(ChotuDay.create({ restaurantId, businessDay: '2026-10-25', score }), isValidation);
    }
  });

  test('day: rejects three reasons', async () => {
    const reasons = [1, 2, 3].map((n) => ({ key: `k${n}`, text: `t${n}` }));
    await assert.rejects(ChotuDay.create({ restaurantId, businessDay: '2026-10-25', reasons }), isValidation);
  });

  test('day: one doc per outlet per business day', async () => {
    await ChotuDay.syncIndexes();
    await ChotuDay.create({ restaurantId, businessDay: '2026-10-25' });
    await assert.rejects(ChotuDay.create({ restaurantId, businessDay: '2026-10-25' }), (e) => e.code === 11000);
  });

  test('day: setReply upserts the day and replaces a person\'s reply', async () => {
    const a = oid(), b = oid();
    await ChotuDay.setReply(restaurantId, '2026-10-25', { staffId: a, value: 4, raw: 'char' });
    await ChotuDay.setReply(restaurantId, '2026-10-25', { staffId: a, value: 2, raw: 'do' });
    await ChotuDay.setReply(restaurantId, '2026-10-25', { staffId: b, value: 5, raw: '5' });
    assert.equal(await ChotuDay.countDocuments({}), 1);
    const doc = await ChotuDay.findOne({});
    assert.equal(doc.replies.length, 2);
    assert.equal(doc.replies.find((r) => r.staffId.equals(a)).value, 2);
  });

  test('prefs: forUser creates defaults once', async () => {
    await ChotuPrefs.syncIndexes();
    const staffId = oid();
    const p1 = await ChotuPrefs.forUser(restaurantId, staffId);
    const p2 = await ChotuPrefs.forUser(restaurantId, staffId);
    assert.equal(String(p1._id), String(p2._id));
    assert.equal(p1.whatsapp, true);
    assert.equal(p1.volume, 'normal');
    assert.equal(p1.lang, 'hinglish');
    assert.equal(p1.quietHours.start, null);
  });

  test('prefs: owner and manager on one outlet are separate rows', async () => {
    await ChotuPrefs.syncIndexes();
    const owner = await ChotuPrefs.forUser(restaurantId, restaurantId);
    const mgr = await ChotuPrefs.forUser(restaurantId, oid());
    assert.notEqual(String(owner._id), String(mgr._id));
  });

  test('prefs: rejects quietHours 25:00', async () => {
    await assert.rejects(
      ChotuPrefs.create({ restaurantId, staffId: oid(), quietHours: { start: '25:00', end: '06:00' } }),
      isValidation);
  });
});
