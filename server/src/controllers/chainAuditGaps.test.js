// Two findings from the Tasks 2-3 review, both reproduced before fixing.
//
// 1. Branch grants are access, and the diff ignored them. Widening a grant
//    from 'view' to 'full' and adding `cash` inside it recorded a row with no
//    changes at all — identical to a rename, for an edit that lets someone
//    spend money.
// 2. The approval check was read-then-save, so a simultaneous approve and
//    reject both passed and both wrote. The timeline would then carry a
//    decision that had already been overwritten.

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import GroupMember from '../models/GroupMember.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import Restaurant from '../models/Restaurant.js';
import Expense from '../models/Expense.js';
import ChainAuditLog from '../models/ChainAuditLog.js';
import { updateMember } from './groupAdmin.controller.js';
import { actGroupApproval } from './groupFinance.controller.js';
import { diffBranchGrants } from '../services/chainAudit.service.js';

let mongod, group, resto;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }

beforeEach(async () => {
  await Promise.all([GroupMember.deleteMany({}), ChainAuditLog.deleteMany({}), RestaurantGroup.deleteMany({}), Expense.deleteMany({}), Restaurant.deleteMany({})]);
  resto = await Restaurant.create({ name: 'Andheri', owner: { name: 'o', email: 'r@x.com', phone: '1', passwordHash: 'h' } });
  group = await RestaurantGroup.create({
    name: 'Chain', owner: { name: 'Owner Name', email: 'o@x.com', phone: '1', passwordHash: 'h' },
    branches: [{ restaurantId: resto._id, access: 'full' }],
  });
});

describe('diffBranchGrants', () => {
  test('nothing moved reads as undefined', () => {
    const same = [{ restaurantId: 'r1', role: 'custom', access: 'full', permissions: ['menu'] }];
    assert.equal(diffBranchGrants(same, structuredClone(same)), undefined);
    assert.equal(diffBranchGrants([], []), undefined);
  });

  test('an access flip is recorded with both sides', () => {
    const d = diffBranchGrants(
      [{ restaurantId: 'r1', role: 'custom', access: 'view', permissions: [] }],
      [{ restaurantId: 'r1', role: 'custom', access: 'full', permissions: [] }]
    );
    assert.deepEqual(d.changed[0].access, { from: 'view', to: 'full' });
  });

  test('a branch gained and a branch lost are both named', () => {
    const d = diffBranchGrants(
      [{ restaurantId: 'r1', access: 'full', permissions: [] }],
      [{ restaurantId: 'r2', access: 'view', permissions: [] }]
    );
    assert.equal(d.added[0].restaurantId, 'r2');
    assert.equal(d.removed[0].restaurantId, 'r1');
  });
});

describe('a widened branch grant is no longer invisible', () => {
  test('view -> full plus new in-branch powers records what moved', async () => {
    const m = await GroupMember.create({
      groupId: group._id, email: 'a@x.com', passwordHash: 'h', name: 'Asha',
      permissions: ['overview'],
      branches: [{ restaurantId: resto._id, role: 'custom', access: 'view', permissions: [] }],
    });
    await updateMember({
      user: { id: String(group._id), role: 'group_owner', groupId: String(group._id) },
      params: { id: String(group._id), mid: String(m._id) },
      body: { branches: [{ restaurantId: String(resto._id), role: 'custom', access: 'full', permissions: ['cash'] }] },
    }, mkRes(), (e) => { throw e; });

    const row = await ChainAuditLog.findOne({ action: 'member.updated' }).lean();
    assert.ok(row.changes?.branches, 'a widened branch grant must not read as a rename');
    const ch = row.changes.branches.changed[0];
    assert.deepEqual(ch.access, { from: 'view', to: 'full' });
    assert.deepEqual(ch.permissions.added, ['cash']);
  });

  test('a rename still records no access change at all', async () => {
    const m = await GroupMember.create({ groupId: group._id, email: 'b@x.com', passwordHash: 'h', name: 'Old', permissions: ['overview'] });
    await updateMember({
      user: { id: String(group._id), role: 'group_owner', groupId: String(group._id) },
      params: { id: String(group._id), mid: String(m._id) },
      body: { name: 'New' },
    }, mkRes(), (e) => { throw e; });
    const row = await ChainAuditLog.findOne({ action: 'member.updated' }).lean();
    assert.equal(row.changes?.added, undefined);
    assert.equal(row.changes?.branches, undefined);
  });
});

describe('one decision per expense', () => {
  test('simultaneous approve and reject: exactly one wins', async () => {
    const e = await Expense.create({
      restaurantId: resto._id, type: 'expense', paymentMode: 'cash', amount: 12400,
      notes: 'Vendor payment', approval: { status: 'pending' },
    });
    const call = (action) => {
      const res = mkRes();
      return actGroupApproval({
        user: { id: String(group._id), role: 'group_owner', groupId: String(group._id) },
        params: { rid: String(resto._id), expenseId: String(e._id) },
        body: { action },
      }, res, () => {}).then(() => res);
    };
    const [a, b] = await Promise.all([call('approve'), call('reject')]);

    const winners = [a, b].filter((r) => r.code === 200);
    const losers = [a, b].filter((r) => r.code === 404);
    assert.equal(winners.length, 1, 'exactly one decision may land');
    assert.equal(losers.length, 1, 'the other must be told it is no longer pending');

    // And the timeline must not claim a decision that did not survive.
    const rows = await ChainAuditLog.find({ 'target.id': e._id }).lean();
    assert.equal(rows.length, 1, 'one decision, one row');
    const fresh = await Expense.findById(e._id).lean();
    assert.equal(rows[0].action, fresh.approval.status === 'approved' ? 'finance.approved' : 'finance.rejected');
  });
});
