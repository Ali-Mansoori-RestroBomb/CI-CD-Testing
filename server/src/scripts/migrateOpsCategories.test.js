import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import OpsProcess from '../models/OpsProcess.js';
import { DEFAULT_CATEGORIES } from '../services/opsCategory.service.js';
import { migrate } from './migrate-ops-categories.js';

let mongod;
const RID = new mongoose.Types.ObjectId();

before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await mongoose.connection.db.collection('opsprocesses').deleteMany({});
  await mongoose.connection.db.collection('opsruns').deleteMany({});
});

// Inserted with the RAW driver, not OpsProcess.create — the new schema
// requires `category` and would strip the legacy `phase` field before this
// test could ever write it, silently turning the fixture into something the
// migration was never exercised against.
async function seedLegacyProcess(restaurantId = RID) {
  const pid = new mongoose.Types.ObjectId();
  await mongoose.connection.db.collection('opsprocesses').insertOne({
    _id: pid, restaurantId, name: 'Daily operations', isActive: true,
    tasks: [
      { _id: new mongoose.Types.ObjectId(), label: 'Opening photo', phase: 'opening', proof: 'photo', recurrence: { kind: 'daily' }, order: 0 },
      { _id: new mongoose.Types.ObjectId(), label: 'Lock up', phase: 'closing', proof: 'none', recurrence: { kind: 'daily' }, order: 1 },
    ],
  });
  return pid;
}

test('it seeds defaults and maps every task phase onto a category', async () => {
  const pid = new mongoose.Types.ObjectId();
  await mongoose.connection.db.collection('opsprocesses').insertOne({
    _id: pid, restaurantId: RID, name: 'Daily operations', isActive: true,
    tasks: [
      { _id: new mongoose.Types.ObjectId(), label: 'Opening photo', phase: 'opening', proof: 'photo', recurrence: { kind: 'daily' }, order: 0 },
      { _id: new mongoose.Types.ObjectId(), label: 'Lock up', phase: 'closing', proof: 'none', recurrence: { kind: 'daily' }, order: 1 },
    ],
  });

  await migrate();

  const p = await mongoose.connection.db.collection('opsprocesses').findOne({ _id: pid });
  assert.deepEqual(p.categories.map((c) => c.key), ['opening', 'during', 'closing']);
  assert.equal(p.tasks[0].category, 'opening');
  assert.equal(p.tasks[1].category, 'closing');
  assert.ok(!('phase' in p.tasks[0]), 'old phase left behind');
});

test('it backfills categoryLabel on existing runs', async () => {
  const rid2 = new mongoose.Types.ObjectId();
  await mongoose.connection.db.collection('opsruns').insertOne({
    restaurantId: RID, processId: rid2, date: '2026-08-13',
    entries: [{ taskId: new mongoose.Types.ObjectId(), label: 'Lock up', phase: 'closing', proof: 'none', status: 'done', auto: false }],
  });
  await migrate();
  const run = await mongoose.connection.db.collection('opsruns').findOne({ date: '2026-08-13' });
  assert.equal(run.entries[0].category, 'closing');
  assert.equal(run.entries[0].categoryLabel, 'Closing');
});

test('running it twice changes nothing the second time', async () => {
  // A migration that is not idempotent cannot be re-run after a partial
  // failure, which is exactly when you need to re-run it.
  await seedLegacyProcess();
  const first = await migrate();
  const second = await migrate();
  assert.ok(first.processes >= 1);
  assert.equal(second.processes, 0, 'second run touched a process again');
  assert.equal(second.runs, 0, 'second run touched a run again');
});

test('a process created after the migration is left alone', async () => {
  await migrate();
  const p = await OpsProcess.create({
    restaurantId: RID, name: 'New', tasks: [{ label: 'X', category: 'opening', recurrence: { kind: 'daily' } }],
  });
  const res = await migrate();
  assert.equal(res.processes, 0);
  const after = await OpsProcess.findById(p._id).lean();
  assert.deepEqual(after.categories.map((c) => c.key), ['opening', 'during', 'closing']);
});

// ==================================================================
// Review round 2, Important 3: the original filters keyed on a
// document-level marker ('does categories/categoryLabel exist anywhere'),
// not "does any element still need work" — which converges wrong on two
// shapes neither of the fixtures above contain.

// 3(a): an entry-less run (a process with no tasks due that day, or none at
// all yet — routine while a checklist is being built) must never be
// reported as needing another pass, or an operator running this script can
// never tell whether it actually finished.
test('a run with no entries at all converges immediately, not forever', async () => {
  const pid = new mongoose.Types.ObjectId();
  await mongoose.connection.db.collection('opsruns').insertOne({
    restaurantId: RID, processId: pid, date: '2026-08-13', entries: [],
  });
  const first = await migrate();
  const second = await migrate();
  assert.equal(second.runs, 0, 'an entry-less run should never need touching twice');
  void first;
});

// 3(b): a run with one already-migrated entry and one still-legacy entry —
// the shape a crash mid-migration leaves behind. A dotted-path
// `{ 'entries.categoryLabel': { $exists: false } }` matches only when NO
// element has the field, so a mixed array like this is skipped and
// `migrate()` reports success while the legacy entry is left permanently
// untickable (Critical 1).
test('a run with one already-migrated entry and one still-legacy entry is still picked up', async () => {
  const pid = new mongoose.Types.ObjectId();
  const legacyTaskId = new mongoose.Types.ObjectId();
  await mongoose.connection.db.collection('opsruns').insertOne({
    _id: pid, restaurantId: RID, processId: new mongoose.Types.ObjectId(), date: '2026-08-13',
    entries: [
      { taskId: new mongoose.Types.ObjectId(), label: 'Already done', category: 'opening', categoryLabel: 'Opening', proof: 'none' },
      { taskId: legacyTaskId, label: 'Lock up', phase: 'closing', proof: 'none' },
    ],
  });
  const res = await migrate();
  assert.ok(res.runs >= 1, 'the half-migrated run was not picked up at all');
  const run = await mongoose.connection.db.collection('opsruns').findOne({ _id: pid });
  assert.equal(run.entries[0].category, 'opening', "the already-migrated entry must not be touched again");
  assert.equal(run.entries[1].category, 'closing');
  assert.equal(run.entries[1].categoryLabel, 'Closing');
  assert.ok(!('phase' in run.entries[1]));
});

// The process-side analog of 3(b) — `tasks.category` half-populated.
test('a process with one already-migrated task and one still-legacy task is still picked up', async () => {
  const pid = new mongoose.Types.ObjectId();
  const legacyTaskId = new mongoose.Types.ObjectId();
  await mongoose.connection.db.collection('opsprocesses').insertOne({
    _id: pid, restaurantId: RID, name: 'Half migrated', isActive: true,
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    tasks: [
      { _id: new mongoose.Types.ObjectId(), label: 'Already tagged', category: 'opening', proof: 'none', recurrence: { kind: 'daily' } },
      { _id: legacyTaskId, label: 'Lock up', phase: 'closing', proof: 'none', recurrence: { kind: 'daily' } },
    ],
  });
  const res = await migrate();
  assert.ok(res.processes >= 1, 'the half-migrated process was not picked up at all');
  const p = await mongoose.connection.db.collection('opsprocesses').findOne({ _id: pid });
  assert.equal(p.tasks[0].category, 'opening', 'the already-migrated task must not be touched again');
  assert.equal(p.tasks[1].category, 'closing');
  assert.ok(!('phase' in p.tasks[1]));
});

// ==================================================================
// Review round 2, Important 4: the original migration read a document,
// rebuilt the WHOLE array in JS, and $set it back keyed on _id alone — an
// operator ticking a task mid-migration would have that tick silently
// reverted with no error. Simulated by patching the raw driver's shared
// Collection prototype (not one instance — `db.collection(name)` returns a
// fresh wrapper per call, confirmed empirically, so only a prototype-level
// patch reaches the calls migrate() makes internally) to inject a
// concurrent write the instant migrate() issues its own write for this
// document — landing exactly between migrate()'s read and its write, the
// same race the review's repro described.
test('a tick landing between the migration reading and writing a run is not reverted', async () => {
  const runId = new mongoose.Types.ObjectId();
  const taskId = new mongoose.Types.ObjectId();
  await mongoose.connection.db.collection('opsruns').insertOne({
    _id: runId, restaurantId: RID, processId: new mongoose.Types.ObjectId(), date: '2026-08-13',
    entries: [{ taskId, label: 'Lock up', phase: 'closing', proof: 'none', status: 'pending', auto: false }],
  });

  const rawColl = mongoose.connection.db.collection('opsruns');
  const proto = Object.getPrototypeOf(rawColl);
  const originalUpdateOne = proto.updateOne;
  let injected = false;
  proto.updateOne = function patched(filter, update, opts) {
    if (!injected && filter?._id?.equals?.(runId)) {
      injected = true;
      return originalUpdateOne.call(
        this,
        { _id: runId, 'entries.taskId': taskId },
        { $set: { 'entries.$.status': 'done', 'entries.$.doneByName': 'Riya' } },
      ).then(() => originalUpdateOne.call(this, filter, update, opts));
    }
    return originalUpdateOne.call(this, filter, update, opts);
  };
  try {
    await migrate();
  } finally {
    proto.updateOne = originalUpdateOne;
  }

  const after = await mongoose.connection.db.collection('opsruns').findOne({ _id: runId });
  assert.equal(after.entries[0].status, 'done', 'the concurrent tick was reverted by the migration');
  assert.equal(after.entries[0].doneByName, 'Riya', 'the concurrent tick was reverted by the migration');
  assert.equal(after.entries[0].category, 'closing');
  assert.equal(after.entries[0].categoryLabel, 'Closing');
});

// ==================================================================
// FINAL REVIEW, finding 4: the test above proves a concurrent TICK survives
// the migration, but that is entirely down to the migration's own `$set`
// never mentioning `status`/`doneByName` — it would survive with or without
// the write-time CAS re-filter (`entries.$elemMatch: { ..., categoryLabel:
// { $exists: false } }`) that the docblock (lines 47-53) credits for it. What
// the CAS filter actually guards is a DIFFERENT race: another writer (a
// concurrent migration run, a hand fix) migrating the SAME entry to a
// DIFFERENT value between this script's read and its own write. Without the
// re-filter, this script's write would still match on `taskId` alone and
// clobber that concurrent value with its own STALE, read-time-computed one.
test("a run entry migrated by someone else between this script's read and write is not overwritten with a stale value", async () => {
  const runId = new mongoose.Types.ObjectId();
  const taskId = new mongoose.Types.ObjectId();
  await mongoose.connection.db.collection('opsruns').insertOne({
    _id: runId, restaurantId: RID, processId: new mongoose.Types.ObjectId(), date: '2026-08-13',
    entries: [{ taskId, label: 'Lock up', phase: 'closing', proof: 'none', status: 'pending', auto: false }],
  });

  const rawColl = mongoose.connection.db.collection('opsruns');
  const proto = Object.getPrototypeOf(rawColl);
  const originalUpdateOne = proto.updateOne;
  let injected = false;
  proto.updateOne = function patched(filter, update, opts) {
    // Identify THIS script's own write for this entry specifically (its
    // update sets `entries.$.category`) — not the tick-shaped writes another
    // test in this file injects, and not anything from the read-side cursor.
    if (!injected && filter?._id?.equals?.(runId) && update?.$set?.['entries.$.category'] !== undefined) {
      injected = true;
      // A concurrent migration to a DIFFERENT value than this script's own
      // (stale, phase:'closing'-derived) read would compute — landing
      // exactly between the read and this write, the same race the tick test
      // above simulates for a different field.
      return originalUpdateOne.call(
        this,
        { _id: runId, 'entries.taskId': taskId },
        { $set: { 'entries.$.category': 'during', 'entries.$.categoryLabel': 'During the day' } },
      ).then(() => originalUpdateOne.call(this, filter, update, opts));
    }
    return originalUpdateOne.call(this, filter, update, opts);
  };
  try {
    await migrate();
  } finally {
    proto.updateOne = originalUpdateOne;
  }

  const after = await mongoose.connection.db.collection('opsruns').findOne({ _id: runId });
  assert.equal(after.entries[0].category, 'during', "the migration overwrote a concurrently-migrated entry with its own stale read");
  assert.equal(after.entries[0].categoryLabel, 'During the day', "the migration overwrote a concurrently-migrated entry with its own stale read");
});

// ==================================================================
// Review round 2, Minor 6: the 'during' fallback for an unrecognised phase
// was undocumented and untested — an operator running this against real
// data would have no way to learn it happened.
test('an unrecognised legacy phase value falls back to "during", and the sweep is counted', async () => {
  const pid = new mongoose.Types.ObjectId();
  await mongoose.connection.db.collection('opsprocesses').insertOne({
    _id: pid, restaurantId: RID, name: 'Weird', isActive: true,
    tasks: [{ _id: new mongoose.Types.ObjectId(), label: 'Mystery', phase: 'midnight', proof: 'none', recurrence: { kind: 'daily' } }],
  });
  const res = await migrate();
  const p = await mongoose.connection.db.collection('opsprocesses').findOne({ _id: pid });
  assert.equal(p.tasks[0].category, 'during');
  assert.ok(res.unknownPhaseFallbacks >= 1, 'the fallback sweep was not counted');
});

// Review round 2, Minor 7: `LABEL_FOR[phase]` as a plain-object lookup walks
// the prototype chain — `phase: 'toString'` resolves to Object.prototype's
// real toString FUNCTION, which is truthy, so the old `LABEL_FOR[phase] ?
// phase : 'during'` mistook it for a known category. Function-valued BSON
// fields are silently dropped by the driver, producing an entry that could
// never converge.
test("a phase value that collides with Object.prototype does not poison the category", async () => {
  const pid = new mongoose.Types.ObjectId();
  await mongoose.connection.db.collection('opsprocesses').insertOne({
    _id: pid, restaurantId: RID, name: 'Gremlin', isActive: true,
    tasks: [{ _id: new mongoose.Types.ObjectId(), label: 'Gremlin task', phase: 'toString', proof: 'none', recurrence: { kind: 'daily' } }],
  });
  await migrate();
  const p = await mongoose.connection.db.collection('opsprocesses').findOne({ _id: pid });
  assert.equal(p.tasks[0].category, 'during', 'a prototype-chain collision was mistaken for a known category');
});
