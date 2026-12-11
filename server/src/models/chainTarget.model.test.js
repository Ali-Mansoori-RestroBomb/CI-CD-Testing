import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import ChainTarget from './ChainTarget.js';
import ChainAuditLog from './ChainAuditLog.js';

const oid = () => new mongoose.Types.ObjectId();

// IMPORTANT: use the ASYNC validate(), never validateSync(). validateSync
// skips pre('validate') hooks entirely, so a test written against it passes
// while asserting nothing about them. That exact mistake shipped on this
// branch once already.

test('a branch-scope target without a restaurantId is rejected', async () => {
  const t = new ChainTarget({ groupId: oid(), metric: 'foodCostPct', scope: 'branch', value: 30 });
  await assert.rejects(() => t.validate(), /restaurantId/i);
});

test('a chain-scope target has its restaurantId forced to null', async () => {
  const t = new ChainTarget({ groupId: oid(), metric: 'foodCostPct', scope: 'chain', restaurantId: oid(), value: 30 });
  await t.validate();
  assert.equal(t.restaurantId, null);
});

test('an unknown metric is rejected', async () => {
  const t = new ChainTarget({ groupId: oid(), metric: 'vibes', scope: 'chain', value: 30 });
  await assert.rejects(() => t.validate(), /vibes/);
});

test('a target with no value is valid — a proposal can exist before an approval', async () => {
  const t = new ChainTarget({
    groupId: oid(), metric: 'revenue', scope: 'chain',
    pending: { value: 25000, proposedByName: 'Priya' },
  });
  await t.validate();
  assert.equal(t.value, null);
  assert.equal(t.pending.value, 25000);
});

test('the natural key is unique', () => {
  const idx = ChainTarget.schema.indexes().find(([keys]) =>
    keys.groupId === 1 && keys.metric === 1 && keys.scope === 1 && keys.restaurantId === 1);
  assert.ok(idx, 'no index on (groupId, metric, scope, restaurantId)');
  assert.equal(idx[1].unique, true);
});

test('the audit log accepts the target vocabulary', () => {
  const actions = ChainAuditLog.schema.path('action').enumValues;
  for (const a of ['target.set', 'target.proposed', 'target.approved', 'target.rejected', 'target.cleared']) {
    assert.ok(actions.includes(a), `audit action "${a}" is missing`);
  }
  assert.ok(ChainAuditLog.schema.path('target.type').enumValues.includes('target'));
});

test('the audit log keeps every pre-existing action and target.type value', () => {
  // Rows already in the database carry these values. Extending the shared
  // enum must never drop or rename one of them.
  const actions = ChainAuditLog.schema.path('action').enumValues;
  for (const a of [
    'member.created', 'member.updated', 'member.deactivated',
    'member.reactivated', 'member.password_reset',
    'finance.approved', 'finance.rejected',
    'offer.published', 'offer.updated',
  ]) {
    assert.ok(actions.includes(a), `pre-existing audit action "${a}" is missing`);
  }

  const targetTypes = ChainAuditLog.schema.path('target.type').enumValues;
  for (const t of ['member', 'expense', 'offer']) {
    assert.ok(targetTypes.includes(t), `pre-existing target.type "${t}" is missing`);
  }
});
