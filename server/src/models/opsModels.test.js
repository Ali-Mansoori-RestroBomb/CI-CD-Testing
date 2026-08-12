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

test('a task takes a phase, a proof kind and a recurrence', async () => {
  const p = new OpsProcess({
    restaurantId: oid(), name: 'Daily operations',
    tasks: [{ label: 'Opening photo', phase: 'opening', proof: 'photo', recurrence: { kind: 'daily' } }],
  });
  await p.validate();
  assert.equal(p.tasks[0].phase, 'opening');
  assert.equal(p.tasks[0].proof, 'photo');
  assert.equal(p.tasks[0].assignee.kind, 'role');
});

test('an unknown phase or proof kind is rejected', async () => {
  const bad = (task) => new OpsProcess({ restaurantId: oid(), name: 'X', tasks: [task] }).validate();
  await assert.rejects(() => bad({ label: 'A', phase: 'midnight', recurrence: { kind: 'daily' } }));
  await assert.rejects(() => bad({ label: 'A', phase: 'opening', proof: 'fingerprint', recurrence: { kind: 'daily' } }));
});

test('assignment takes a role or a staff member', async () => {
  const staffId = oid();
  const p = new OpsProcess({
    restaurantId: oid(), name: 'X',
    tasks: [
      { label: 'Uniform', phase: 'opening', recurrence: { kind: 'daily' }, assignee: { kind: 'role', role: 'supervisor' } },
      { label: 'Tally', phase: 'closing', recurrence: { kind: 'daily' }, assignee: { kind: 'staff', staffId } },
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
    tasks: [{ label: 'A', phase: 'opening', recurrence: { kind: 'daily' }, assignee: { kind: 'role', role: 'chief-vibes-officer' } }],
  }).validate());
});

test('an unknown autoSource is rejected', async () => {
  await assert.rejects(() => new OpsProcess({
    restaurantId: oid(), name: 'X',
    tasks: [{ label: 'A', phase: 'opening', recurrence: { kind: 'daily' }, autoSource: 'vibes' }],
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
    entries: [{ taskId: oid(), label: 'Opening photo', phase: 'opening', proof: 'photo' }],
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
