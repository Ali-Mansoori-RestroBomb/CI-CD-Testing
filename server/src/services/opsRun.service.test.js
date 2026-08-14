import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import OpsProcess from '../models/OpsProcess.js';
import OpsRun from '../models/OpsRun.js';
import { buildEntries, materialiseRun, materialiseAll } from './opsRun.service.js';

let mongod;
const RID = new mongoose.Types.ObjectId();
const OTHER_RID = new mongoose.Types.ObjectId();

before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await OpsProcess.deleteMany({}); await OpsRun.deleteMany({}); });

const daily = (label, extra = {}) => ({ label, category: 'opening', recurrence: { kind: 'daily' }, ...extra });

async function seed(tasks, restaurantId = RID) {
  return OpsProcess.create({ restaurantId, name: 'Daily operations', tasks });
}

test('buildEntries includes only the tasks due that day', () => {
  const p = {
    tasks: [
      { _id: 'a', label: 'Every day', category: 'opening', proof: 'none', recurrence: { kind: 'daily' } },
      { _id: 'b', label: 'Sundays', category: 'closing', proof: 'none', recurrence: { kind: 'weekly', daysOfWeek: [0] } },
    ],
  };
  const wed = buildEntries(p, '2026-08-12');
  assert.deepEqual(wed.map((e) => e.label), ['Every day']);
  const sun = buildEntries(p, '2026-08-16');
  assert.deepEqual(sun.map((e) => e.label).sort(), ['Every day', 'Sundays']);
});

test('buildEntries snapshots the label rather than referencing the task', () => {
  const p = { tasks: [{ _id: 'a', label: 'Opening photo', category: 'opening', proof: 'photo', recurrence: { kind: 'daily' } }] };
  const [entry] = buildEntries(p, '2026-08-12');
  assert.equal(entry.label, 'Opening photo');
  assert.equal(entry.proof, 'photo');
  assert.equal(entry.status, 'pending');
});

// task-7 review, Important 2: `auto` only ever turns true once the system
// has actually fired — a task fed by a signal that HASN'T fired yet needs a
// different field to be told apart from an ordinary hand-tickable one, since
// tickEntry refuses it (opsRun.controller.js's `task.autoSource` lookup)
// whether or not it has fired.
test('buildEntries snapshots autoSource, so a not-yet-fired system task is still marked', () => {
  const p = { tasks: [{ _id: 'a', label: 'Stock checked', category: 'opening', proof: 'none', recurrence: { kind: 'daily' }, autoSource: 'stock_submitted' }] };
  const [entry] = buildEntries(p, '2026-08-12');
  assert.equal(entry.autoSource, 'stock_submitted');
  assert.equal(entry.status, 'pending');
  assert.equal(entry.auto, false);
});

test('an ordinary task has no autoSource at all', () => {
  const p = { tasks: [{ _id: 'a', label: 'Opening photo', category: 'opening', proof: 'none', recurrence: { kind: 'daily' } }] };
  const [entry] = buildEntries(p, '2026-08-12');
  assert.equal(entry.autoSource, undefined);
});

test('a run is created once for a date and reused after', async () => {
  const p = await seed([daily('Opening photo')]);
  const first = await materialiseRun(RID, p._id, '2026-08-12');
  const second = await materialiseRun(RID, p._id, '2026-08-12');
  assert.equal(String(first._id), String(second._id));
  assert.equal(await OpsRun.countDocuments({}), 1);
});

test('two concurrent first-touches still produce exactly one run', async () => {
  // A page-open and an auto-event can both be the first touch of a day. The
  // unique index is what keeps that race to one run.
  const p = await seed([daily('Opening photo')]);
  const results = await Promise.all([
    materialiseRun(RID, p._id, '2026-08-12'),
    materialiseRun(RID, p._id, '2026-08-12'),
  ]);
  assert.equal(await OpsRun.countDocuments({}), 1);
  assert.equal(String(results[0]._id), String(results[1]._id));
});

test('materialising a later day does not disturb an earlier one', async () => {
  const p = await seed([daily('Opening photo')]);
  const day1 = await materialiseRun(RID, p._id, '2026-08-12');
  await OpsRun.updateOne({ _id: day1._id }, { $set: { 'entries.0.status': 'done' } });
  await materialiseRun(RID, p._id, '2026-08-13');
  // A later date's own upsert must not touch the earlier document at all (the
  // filter's `date` differs, so this holds under either $set or $setOnInsert —
  // it is the next line, re-touching day1's OWN date, that actually exercises
  // the $setOnInsert protection: a second touch of an already-materialised day
  // must not rebuild it and wipe the tick that was already made).
  await materialiseRun(RID, p._id, '2026-08-12');
  const reread = await OpsRun.findById(day1._id);
  assert.equal(reread.entries[0].status, 'done');
  assert.equal(await OpsRun.countDocuments({}), 2);
});

test("renaming a task leaves yesterday's record reading the old label", async () => {
  const p = await seed([daily('Opening photo')]);
  await materialiseRun(RID, p._id, '2026-08-12');
  p.tasks[0].label = 'Opening picture';
  await p.save();
  const yesterday = await OpsRun.findOne({ date: '2026-08-12' });
  assert.equal(yesterday.entries[0].label, 'Opening photo');
});

test('a process belonging to another outlet is refused', async () => {
  const p = await seed([daily('Opening photo')], OTHER_RID);
  assert.equal(await materialiseRun(RID, p._id, '2026-08-12'), null);
  assert.equal(await OpsRun.countDocuments({}), 0);
});

test('an inactive process materialises nothing', async () => {
  const p = await seed([daily('Opening photo')]);
  p.isActive = false;
  await p.save();
  assert.equal(await materialiseRun(RID, p._id, '2026-08-12'), null);
});

test('materialiseAll covers every active process for the outlet only', async () => {
  await seed([daily('A')]);
  await seed([daily('B')]);
  await seed([daily('C')], OTHER_RID);
  const runs = await materialiseAll(RID, '2026-08-12');
  assert.equal(runs.length, 2);
  assert.equal(await OpsRun.countDocuments({ restaurantId: OTHER_RID }), 0);
});

test('an entry snapshots the category LABEL, so a rename cannot rewrite history', async () => {
  const p = await OpsProcess.create({
    restaurantId: RID, name: 'Daily',
    categories: [{ key: 'closing', label: 'Closing', order: 0 }],
    tasks: [{ label: 'Lock up', category: 'closing', recurrence: { kind: 'daily' } }],
  });
  await materialiseRun(RID, p._id, '2026-08-14');

  p.categories[0].label = 'End of day';
  await p.save();

  const run = await OpsRun.findOne({ processId: p._id, date: '2026-08-14' });
  assert.equal(run.entries[0].categoryLabel, 'Closing', 'history was rewritten by a rename');
  assert.equal(run.entries[0].category, 'closing', 'the key must still resolve');
});

test('a category deleted after the fact leaves the record readable', async () => {
  const p = await OpsProcess.create({
    restaurantId: RID, name: 'Daily',
    categories: [{ key: 'supplier-day', label: 'Supplier day', order: 0 }],
    tasks: [{ label: 'Check delivery', category: 'supplier-day', recurrence: { kind: 'daily' } }],
  });
  await materialiseRun(RID, p._id, '2026-08-14');
  p.categories = [{ key: 'opening', label: 'Opening', order: 0 }];
  p.tasks[0].category = 'opening';
  await p.save();

  const run = await OpsRun.findOne({ processId: p._id, date: '2026-08-14' });
  assert.equal(run.entries[0].categoryLabel, 'Supplier day');
});
