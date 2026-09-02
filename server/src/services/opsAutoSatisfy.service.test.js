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
    { label: 'Stock checked', category: 'during', recurrence: { kind: 'daily' }, autoSource },
    { label: 'Uniform check', category: 'opening', recurrence: { kind: 'daily' } },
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
  const run1 = await OpsRun.findOne({ processId: p._id });
  const entry1 = run1.entries.find((e) => e.auto);
  // Two calls in a row can land inside the same millisecond, which makes
  // `first === second` true whether or not the second call actually wrote
  // anything — that assertion alone is vacuous (a reviewer proved it passes
  // 7/7 with both idempotency guards removed). Stamp a deliberately
  // distinguishable timestamp onto the already-done entry directly, then
  // assert the second call leaves it EXACTLY there — any guard-free
  // implementation overwrites it with `new Date()`, which this can never
  // equal by chance.
  const past = new Date('2020-01-01T00:00:00.000Z');
  await OpsRun.updateOne(
    { _id: run1._id, 'entries.taskId': entry1.taskId },
    { $set: { 'entries.$.doneAt': past } },
  );
  await markAutoSatisfied(RID, 'expense_recorded', { date: DATE });
  const run2 = await OpsRun.findOne({ processId: p._id });
  const entry2 = run2.entries.find((e) => e.auto);
  assert.equal(entry2.doneAt.getTime(), past.getTime());
});

test('it touches only the outlet it was given', async () => {
  const mine = await seed('waste_logged');
  const theirs = await seed('waste_logged', OTHER_RID);
  await markAutoSatisfied(RID, 'waste_logged', { date: DATE });
  assert.equal((await OpsRun.findOne({ processId: mine._id })).entries.find((e) => e.auto).status, 'done');
  assert.equal(await OpsRun.countDocuments({ processId: theirs._id }), 0);
});

// The tenant isolation exercised above is genuine, but downstream:
// `materialiseRun` (Task 3) refuses a processId that does not belong to the
// given restaurantId, so the ABOVE test still passes even if this service's
// OWN `OpsProcess.find` query drops `restaurantId` from its filter (a
// reviewer proved this by deleting it and getting 7/7). This service's own
// scoping is defense-in-depth on top of that, and needs its own coverage:
// spy on the exact filter object this file hands to Mongoose, independent of
// what materialiseRun does with it downstream.
test("this service's own OpsProcess query is restaurant-scoped, not only materialiseRun's", async () => {
  await seed('waste_logged');
  const originalFind = OpsProcess.find;
  let capturedFilter = null;
  OpsProcess.find = function spy(filter, ...rest) {
    capturedFilter = filter;
    return originalFind.call(this, filter, ...rest);
  };
  try {
    await markAutoSatisfied(RID, 'waste_logged', { date: DATE });
  } finally {
    OpsProcess.find = originalFind;
  }
  assert.ok(capturedFilter, 'OpsProcess.find was never called');
  assert.equal(String(capturedFilter.restaurantId), String(RID));
});

test('an unknown source is rejected by the whitelist before any query runs', async () => {
  await seed('stock_submitted');
  // A bogus source also matches nothing in the DB (the schema enum can't
  // even store it), so asserting on the RESULT alone is vacuous — a reviewer
  // proved this passes 7/7 with the `AUTO_SOURCES.includes(source)` guard
  // deleted entirely, and it even passes under a version of the function
  // that does nothing at all. Spy on `OpsProcess.find` to assert the guard
  // short-circuits BEFORE any query is issued, not just that the query
  // happens to return nothing.
  const originalFind = OpsProcess.find;
  let called = false;
  OpsProcess.find = function spy(...args) {
    called = true;
    return originalFind.apply(this, args);
  };
  try {
    await markAutoSatisfied(RID, 'vibes_checked', { date: DATE });
  } finally {
    OpsProcess.find = originalFind;
  }
  assert.equal(called, false, 'the whitelist guard should have short-circuited before any query');
  assert.equal(await OpsRun.countDocuments({}), 0);
});

test('it NEVER throws, whatever goes wrong', async () => {
  // An ops-marking failure must not roll back the stock submit it hangs off.
  await assert.doesNotReject(() => markAutoSatisfied(null, 'stock_submitted', { date: DATE }));
  await assert.doesNotReject(() => markAutoSatisfied(RID, null, { date: DATE }));
  await assert.doesNotReject(() => markAutoSatisfied('not-an-objectid', 'stock_submitted', { date: DATE }));
  // A null (not undefined) options bag used to blow up the parameter
  // destructuring itself — outside the try — and return a REJECTED promise
  // straight from the call, before this function ever ran a line of its own
  // body. Verified on Node 22.
  await assert.doesNotReject(() => markAutoSatisfied(RID, 'stock_submitted', null));
});
