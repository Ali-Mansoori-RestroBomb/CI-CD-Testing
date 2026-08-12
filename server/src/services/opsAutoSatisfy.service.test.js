import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import OpsProcess from '../models/OpsProcess.js';
import OpsRun from '../models/OpsRun.js';
import { markAutoSatisfied } from './opsAutoSatisfy.service.js';

let mongod;
const RID = new mongoose.Types.ObjectId();
const OTHER_RID = new mongoose.Types.ObjectId();
const DATE = '2026-08-12';

before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await OpsProcess.deleteMany({}); await OpsRun.deleteMany({}); });

const seed = (autoSource, restaurantId = RID) => OpsProcess.create({
  restaurantId, name: 'Daily operations',
  tasks: [
    { label: 'Stock checked', phase: 'during', recurrence: { kind: 'daily' }, autoSource },
    { label: 'Uniform check', phase: 'opening', recurrence: { kind: 'daily' } },
  ],
});

test('a signal marks its task done and says the system did it', async () => {
  const p = await seed('stock_submitted');
  await markAutoSatisfied(RID, 'stock_submitted', { date: DATE });
  const run = await OpsRun.findOne({ processId: p._id, date: DATE });
  const auto = run.entries.find((e) => e.label === 'Stock checked');
  assert.equal(auto.status, 'done');
  assert.equal(auto.auto, true);
  assert.ok(auto.doneAt);
});

test('it leaves the human tasks alone', async () => {
  const p = await seed('stock_submitted');
  await markAutoSatisfied(RID, 'stock_submitted', { date: DATE });
  const run = await OpsRun.findOne({ processId: p._id, date: DATE });
  assert.equal(run.entries.find((e) => e.label === 'Uniform check').status, 'pending');
});

test('it materialises the run when it fires before anyone opens the tab', async () => {
  // The auto-event can be the first touch of the day.
  await seed('day_closed');
  assert.equal(await OpsRun.countDocuments({}), 0);
  await markAutoSatisfied(RID, 'day_closed', { date: DATE });
  assert.equal(await OpsRun.countDocuments({}), 1);
});

test('marking twice is idempotent and does not move the timestamp', async () => {
  const p = await seed('expense_recorded');
  await markAutoSatisfied(RID, 'expense_recorded', { date: DATE });
  const first = (await OpsRun.findOne({ processId: p._id })).entries.find((e) => e.auto).doneAt;
  await markAutoSatisfied(RID, 'expense_recorded', { date: DATE });
  const second = (await OpsRun.findOne({ processId: p._id })).entries.find((e) => e.auto).doneAt;
  assert.equal(String(first), String(second));
});

test('it touches only the outlet it was given', async () => {
  const mine = await seed('waste_logged');
  const theirs = await seed('waste_logged', OTHER_RID);
  await markAutoSatisfied(RID, 'waste_logged', { date: DATE });
  assert.equal((await OpsRun.findOne({ processId: mine._id })).entries.find((e) => e.auto).status, 'done');
  assert.equal(await OpsRun.countDocuments({ processId: theirs._id }), 0);
});

test('an unknown source does nothing at all', async () => {
  await seed('stock_submitted');
  await markAutoSatisfied(RID, 'vibes_checked', { date: DATE });
  assert.equal(await OpsRun.countDocuments({}), 0);
});

test('it NEVER throws, whatever goes wrong', async () => {
  // An ops-marking failure must not roll back the stock submit it hangs off.
  await assert.doesNotReject(() => markAutoSatisfied(null, 'stock_submitted', { date: DATE }));
  await assert.doesNotReject(() => markAutoSatisfied(RID, null, { date: DATE }));
  await assert.doesNotReject(() => markAutoSatisfied('not-an-objectid', 'stock_submitted', { date: DATE }));
});
