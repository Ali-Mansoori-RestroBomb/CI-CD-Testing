import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import OpsProcess, { AUTO_SOURCES } from './OpsProcess.js';
import OpsRun from './OpsRun.js';

const oid = () => new mongoose.Types.ObjectId();

// Use the ASYNC validate(), never validateSync — validateSync skips
// pre('validate') hooks entirely, so a test written against it asserts nothing
// about them. That mistake has already shipped on this branch once.

test('a process needs a restaurant and a name', async () => {
  await assert.rejects(() => new OpsProcess({}).validate());
});

test('a task takes a category, a proof kind and a recurrence', async () => {
  const p = new OpsProcess({
    restaurantId: oid(), name: 'Daily operations',
    tasks: [{ label: 'Opening photo', category: 'opening', proof: 'photo', recurrence: { kind: 'daily' } }],
  });
  await p.validate();
  assert.equal(p.tasks[0].category, 'opening');
  assert.equal(p.tasks[0].proof, 'photo');
  assert.equal(p.tasks[0].assignee.kind, 'role');
});

// Task 1 replaced `phase` with a free-form `category` string. Whether that
// string actually names one of the process's own `categories[]` is checked
// in `opsProcess.controller.js`'s `categoryProblem` (task 3), not at this
// schema level and so not by this file — see OpsProcess.js's `category`
// docblock and `opsProcess.controller.test.js` for that coverage. `phase`
// itself is STILL a schema field (review round 2, Critical 2 put it back,
// deprecated and optional, purely so a legacy task keeps validating and
// `buildEntries` can fall back to it — see OPS_PHASES's docblock), so
// `bad({ phase: 'midnight', ...no category })` would now fail for TWO
// reasons that have nothing to do with `proof`: `category` is required and
// missing, AND `phase` has its own (unrelated) enum that 'midnight' also
// violates. Neither proves anything about proof validation. Isolate the
// claim this test actually makes — an unknown PROOF kind is rejected — by
// holding every other field valid, including a real category, and
// contrasting against the same task with a valid proof to prove the
// rejection tracks `proof` and nothing else.
test('an unknown proof kind is rejected', async () => {
  const bad = (task) => new OpsProcess({ restaurantId: oid(), name: 'X', tasks: [task] }).validate();
  const validTask = { label: 'A', category: 'opening', proof: 'photo', recurrence: { kind: 'daily' } };
  await assert.doesNotReject(() => bad(validTask));
  await assert.rejects(() => bad({ ...validTask, proof: 'fingerprint' }));
});

test('assignment takes a role or a staff member', async () => {
  const staffId = oid();
  const p = new OpsProcess({
    restaurantId: oid(), name: 'X',
    tasks: [
      { label: 'Uniform', category: 'opening', recurrence: { kind: 'daily' }, assignee: { kind: 'role', role: 'supervisor' } },
      { label: 'Tally', category: 'closing', recurrence: { kind: 'daily' }, assignee: { kind: 'staff', staffId } },
    ],
  });
  await p.validate();
  assert.equal(p.tasks[0].assignee.role, 'supervisor');
  assert.equal(String(p.tasks[1].assignee.staffId), String(staffId));
});

test('a role outside the Staff enum is rejected', async () => {
  // Assignment rides on the existing Staff roles precisely so HRMS extends one
  // concept rather than colliding with a second.
  await assert.rejects(() => new OpsProcess({
    restaurantId: oid(), name: 'X',
    tasks: [{ label: 'A', category: 'opening', recurrence: { kind: 'daily' }, assignee: { kind: 'role', role: 'chief-vibes-officer' } }],
  }).validate());
});

test('an unknown autoSource is rejected', async () => {
  await assert.rejects(() => new OpsProcess({
    restaurantId: oid(), name: 'X',
    tasks: [{ label: 'A', category: 'opening', recurrence: { kind: 'daily' }, autoSource: 'vibes' }],
  }).validate());
  assert.deepEqual(AUTO_SOURCES,
    ['stock_submitted', 'waste_logged', 'expense_recorded', 'day_closed', 'aggregator_live']);
});

test('a run is unique per restaurant, process and date', () => {
  const idx = OpsRun.schema.indexes().find(([k]) =>
    k.restaurantId === 1 && k.processId === 1 && k.date === 1);
  assert.ok(idx, 'no index on (restaurantId, processId, date)');
  assert.equal(idx[1].unique, true);
});

test('a run entry carries a snapshotted label and defaults to pending', async () => {
  const r = new OpsRun({
    restaurantId: oid(), processId: oid(), date: '2026-08-12',
    entries: [{ taskId: oid(), label: 'Opening photo', category: 'opening', categoryLabel: 'Opening', proof: 'photo' }],
  });
  await r.validate();
  assert.equal(r.entries[0].status, 'pending');
  assert.equal(r.entries[0].auto, false);
  assert.equal(r.entries[0].label, 'Opening photo');
});

test('a run date must be a YYYY-MM-DD business date', async () => {
  await assert.rejects(() => new OpsRun({
    restaurantId: oid(), processId: oid(), date: '12/08/2026', entries: [],
  }).validate());
});

test('the ops flag exists on Restaurant and is off by default', async () => {
  const { default: Restaurant } = await import('./Restaurant.js');
  assert.equal(Restaurant.schema.path('flags.ops').defaultValue, false);
});
