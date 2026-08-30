import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { snapshotFromTemplate } from './opsTask.service.js';

const oid = () => new mongoose.Types.ObjectId();

// 2026-08-16 is a Sunday. 2026-08-19 is a Wednesday.
const tpl = (over = {}) => ({
  _id: oid(),
  restaurantId: oid(),
  title: 'Deep clean the fryer',
  details: 'Filter, scrub, refill',
  assignee: { kind: 'staff', staffId: oid() },
  proof: 'photo',
  dueTime: '18:00',
  recurrence: { kind: 'weekly', daysOfWeek: [0] },
  source: 'outlet',
  groupId: null,
  ...over,
});

test('the snapshot copies the content fields, not a reference to the template', () => {
  const t = tpl();
  const snap = snapshotFromTemplate(t, '2026-08-16');
  assert.equal(snap.title, 'Deep clean the fryer');
  assert.equal(snap.details, 'Filter, scrub, refill');
  assert.equal(snap.proof, 'photo');
  assert.equal(snap.dueTime, '18:00');
  assert.equal(snap.assignee.kind, 'staff');
  // Editing the template afterwards must not reach through into the task.
  t.title = 'Something else';
  assert.equal(snap.title, 'Deep clean the fryer');
});

test('the snapshot does NOT carry the filter fields', () => {
  // restaurantId, templateId and dueYmd are the upsert FILTER. Repeating them
  // in $setOnInsert is a Mongo path conflict, not a harmless duplicate.
  const snap = snapshotFromTemplate(tpl(), '2026-08-16');
  assert.equal(snap.restaurantId, undefined);
  assert.equal(snap.templateId, undefined);
  assert.equal(snap.dueYmd, undefined);
});

test('a materialised instance opens its history with the schedule as actor', () => {
  const snap = snapshotFromTemplate(tpl(), '2026-08-16');
  assert.equal(snap.status, 'open');
  assert.equal(snap.createdBy.kind, 'system');
  assert.equal(snap.history.length, 1);
  assert.equal(snap.history[0].action, 'created');
  assert.equal(snap.history[0].actor.kind, 'system');
});

test('a chain-set standard carries its group through to the instance', () => {
  const gid = oid();
  const snap = snapshotFromTemplate(tpl({ source: 'chain', groupId: gid }), '2026-08-16');
  assert.equal(snap.source, 'chain');
  assert.equal(String(snap.groupId), String(gid));
});
