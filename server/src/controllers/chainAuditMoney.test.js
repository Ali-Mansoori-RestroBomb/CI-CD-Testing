// groupFinance.controller.js hardcoded expense.approval.byName to 'Group
// owner'. The id was right, the name was a lie — every expense a CFO approved
// was recorded as approved by the owner. An audit trail over a record that
// already misattributes the actor is worth very little, so both are fixed here.

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import GroupMember from '../models/GroupMember.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import Restaurant from '../models/Restaurant.js';
import Expense from '../models/Expense.js';
import ChainAuditLog from '../models/ChainAuditLog.js';
import { actGroupApproval } from './groupFinance.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }

let group, resto, cfo;
beforeEach(async () => {
  await Promise.all([ChainAuditLog.deleteMany({}), Expense.deleteMany({}), GroupMember.deleteMany({}), RestaurantGroup.deleteMany({}), Restaurant.deleteMany({})]);
  resto = await Restaurant.create({ name: 'Andheri', owner: { name: 'o', email: 'r@x.com', phone: '1', passwordHash: 'h' } });
  group = await RestaurantGroup.create({
    name: 'Chain', owner: { name: 'Owner Name', email: 'o@x.com', phone: '1', passwordHash: 'h' },
    branches: [{ restaurantId: resto._id, access: 'full' }],
  });
  cfo = await GroupMember.create({ groupId: group._id, email: 'cfo@x.com', passwordHash: 'h', name: 'Asha Nair', title: 'CFO' });
});

// `type` and `paymentMode` are both required with enums (Expense.js:8,15).
// Omitting them fails validation before any assertion is reached.
const pendingExpense = () => Expense.create({
  restaurantId: resto._id,
  type: 'expense',
  paymentMode: 'cash',
  amount: 12400,
  notes: 'Vendor payment',
  approval: { status: 'pending' },
});

describe('expense approval', () => {
  test('records the REAL approver, not "Group owner"', async () => {
    const e = await pendingExpense();
    await actGroupApproval({
      user: { id: String(cfo._id), role: 'group_member', groupId: String(group._id), groupPerms: ['finance', 'finance:approve'] },
      params: { rid: String(resto._id), expenseId: String(e._id) },
      body: { action: 'approve' },
    }, mkRes(), (err) => { throw err; });

    const after = await Expense.findById(e._id).lean();
    assert.equal(after.approval.status, 'approved');
    assert.match(after.approval.byName, /Asha Nair/, 'the approver must be named, not called "Group owner"');
    assert.equal(String(after.approval.by), String(cfo._id));
  });

  test('and writes a timeline row with the amount and branch', async () => {
    const e = await pendingExpense();
    await actGroupApproval({
      user: { id: String(cfo._id), role: 'group_member', groupId: String(group._id), groupPerms: ['finance', 'finance:approve'] },
      params: { rid: String(resto._id), expenseId: String(e._id) },
      body: { action: 'approve', note: 'Sept' },
    }, mkRes(), (err) => { throw err; });

    const row = await ChainAuditLog.findOne({ action: 'finance.approved' }).lean();
    assert.ok(row, 'an approval must appear on the timeline');
    assert.equal(row.actor.kind, 'member');
    assert.equal(row.actor.name, 'Asha Nair');
    assert.equal(row.actor.title, 'CFO');
    assert.equal(row.amount, 12400);
    assert.equal(String(row.restaurantId), String(resto._id));
  });

  test('a rejection is a different action, not a silent one', async () => {
    const e = await pendingExpense();
    await actGroupApproval({
      user: { id: String(group._id), role: 'group_owner', groupId: String(group._id) },
      params: { rid: String(resto._id), expenseId: String(e._id) },
      body: { action: 'reject' },
    }, mkRes(), (err) => { throw err; });
    assert.ok(await ChainAuditLog.findOne({ action: 'finance.rejected' }));
  });

  test('a refused approval writes nothing', async () => {
    const e = await pendingExpense();
    const res = mkRes();
    await actGroupApproval({
      user: { id: String(group._id), role: 'group_owner', groupId: String(group._id) },
      params: { rid: new mongoose.Types.ObjectId().toString(), expenseId: String(e._id) },
      body: { action: 'approve' },
    }, res, (err) => { throw err; });
    assert.equal(res.code, 403);
    assert.equal(await ChainAuditLog.countDocuments({}), 0);
  });
});
