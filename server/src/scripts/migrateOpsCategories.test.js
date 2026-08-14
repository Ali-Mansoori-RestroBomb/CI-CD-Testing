import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import OpsProcess from '../models/OpsProcess.js';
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
