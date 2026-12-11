import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import OpsTaskTemplate from './OpsTaskTemplate.js';
import OpsTask, { TASK_STATUSES, TASK_ACTIONS } from './OpsTask.js';

const oid = () => new mongoose.Types.ObjectId();

// Async validate(), never validateSync — validateSync skips pre('validate')
// hooks entirely, so a test written against it asserts nothing about them.

test('a template needs a restaurant, a title and a recurrence', async () => {
  await assert.rejects(() => new OpsTaskTemplate({}).validate());
  await assert.rejects(() => new OpsTaskTemplate({ restaurantId: oid(), title: 'Deep clean' }).validate());
  const ok = new OpsTaskTemplate({
    restaurantId: oid(), title: 'Deep clean the fryer',
    recurrence: { kind: 'weekly', daysOfWeek: [0] },
  });
  await ok.validate();
  assert.equal(ok.isActive, true);
  assert.equal(ok.proof, 'none');
  assert.equal(ok.assignee.kind, 'role');
});

test('a template rejects an unknown recurrence kind', async () => {
  const build = (recurrence) => new OpsTaskTemplate({ restaurantId: oid(), title: 'X', recurrence }).validate();
  await assert.doesNotReject(() => build({ kind: 'weekly', daysOfWeek: [0] }));
  await assert.rejects(() => build({ kind: 'fortnightly', daysOfWeek: [0] }));
});

test('a task needs a restaurant, a title and a due day', async () => {
  await assert.rejects(() => new OpsTask({}).validate());
  const t = new OpsTask({ restaurantId: oid(), title: 'Fix the signage', dueYmd: '2026-08-21' });
  await t.validate();
  assert.equal(t.status, 'open');
  assert.equal(t.templateId, null, 'a one-off has no template');
  assert.deepEqual(t.photoUrls, []);
  assert.deepEqual(t.history, []);
});

test('a task rejects a status outside the machine', async () => {
  const build = (status) => new OpsTask({ restaurantId: oid(), title: 'X', dueYmd: '2026-08-21', status }).validate();
  await assert.doesNotReject(() => build('flagged'));
  await assert.rejects(() => build('done'), 'ticks are the checklist word; tasks are submitted');
});

test('history events carry an actor, an action and a time', async () => {
  const t = new OpsTask({
    restaurantId: oid(), title: 'X', dueYmd: '2026-08-21',
    history: [{ actor: { kind: 'system', name: 'Schedule' }, action: 'created' }],
  });
  await t.validate();
  assert.equal(t.history[0].actor.kind, 'system');
  assert.ok(t.history[0].at instanceof Date, 'at defaults to now');
});

test('history rejects an action outside the vocabulary', async () => {
  const build = (action) => new OpsTask({
    restaurantId: oid(), title: 'X', dueYmd: '2026-08-21',
    history: [{ actor: { kind: 'staff', name: 'A' }, action }],
  }).validate();
  await assert.doesNotReject(() => build('flagged'));
  await assert.rejects(() => build('deleted'));
});

test('the enums are the ones the controllers branch on', () => {
  // Four different lengths on purpose — a fixture where two counts coincide
  // is how twenty-one earlier tests passed while asserting nothing.
  assert.deepEqual(TASK_STATUSES, ['open', 'submitted', 'accepted', 'flagged']);
  assert.equal(TASK_ACTIONS.length, 7);
  for (const a of ['created', 'assigned', 'reassigned', 'submitted', 'flagged', 'accepted', 'reopened']) {
    assert.ok(TASK_ACTIONS.includes(a), `${a} missing from TASK_ACTIONS`);
  }
});
