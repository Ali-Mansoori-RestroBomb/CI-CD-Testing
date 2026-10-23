import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Notification, { NOTIFICATION_TYPES } from '../../models/Notification.js';

const oid = () => new mongoose.Types.ObjectId();

// These are the enum traps. A missing value here does not degrade — it throws
// a ValidationError out of Notification.create, which createNotification
// rethrows, which 500s the request that assigned the task.

test('the three ops task notification types validate', async () => {
  for (const type of ['ops_task_assigned', 'ops_task_submitted', 'ops_task_flagged']) {
    const doc = new Notification({ restaurantId: oid(), type, title: 'X' });
    await assert.doesNotReject(() => doc.validate(), `${type} is not in NOTIF_TYPES`);
  }
});

test('an unknown type is still rejected — the enum has not been loosened', async () => {
  const doc = new Notification({ restaurantId: oid(), type: 'ops_task_invented', title: 'X' });
  await assert.rejects(() => doc.validate());
});

test('ops_task is a valid refType', async () => {
  const doc = new Notification({
    restaurantId: oid(), type: 'ops_task_assigned', title: 'X',
    refType: 'ops_task', refId: oid(),
  });
  await assert.doesNotReject(() => doc.validate());
});

test('userId is nullable, so every existing notification stays restaurant-wide', async () => {
  const wide = new Notification({ restaurantId: oid(), type: 'low_stock', title: 'X' });
  await wide.validate();
  assert.equal(wide.userId, null, 'default must be null, not undefined or required');

  const mine = new Notification({ restaurantId: oid(), type: 'ops_task_assigned', title: 'X', userId: oid() });
  await assert.doesNotReject(() => mine.validate());
});

test('the ops types are exported in NOTIFICATION_TYPES for callers that enumerate them', () => {
  // 10 pre-existing + 3 task types + 2 ops case types + ops_overdue + staff_request + bill_due/bill_overdue. Asserting the count as well as membership: a
  // fixture that only checks membership passes even if someone duplicates an
  // entry, and duplicated enum values have shipped in this repo before.
  assert.ok(NOTIFICATION_TYPES.includes('ops_case_pending'));
  assert.ok(NOTIFICATION_TYPES.includes('ops_case_pending_owner'));
  assert.equal(NOTIFICATION_TYPES.length, 19);
  assert.equal(new Set(NOTIFICATION_TYPES).size, 19, 'no duplicates');
});
