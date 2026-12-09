import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import Restaurant from '../../models/Restaurant.js';
import Expense from '../../models/Expense.js';
import ExpenseCategory from '../../models/ExpenseCategory.js';
import { getGroupApprovals, actGroupApproval } from '../groupFinance.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
function mkRes() { return { code: 200, body: null, status(c){this.code=c;return this;}, json(b){this.body=b;return this;} }; }

test('group approvals: list + approve (full-access) + reject-write on view + non-member', async () => {
  const rA = await Restaurant.create({ name:'A', owner:{ name:'o', email:`a${Date.now()}${Math.random()}@x.com`, phone:'1', passwordHash:'h' }, settings:{ timezone:'Asia/Kolkata' } });
  const rB = await Restaurant.create({ name:'B', owner:{ name:'o', email:`b${Date.now()}${Math.random()}@x.com`, phone:'2', passwordHash:'h' }, settings:{ timezone:'Asia/Kolkata' } });
  const rC = await Restaurant.create({ name:'C', owner:{ name:'o', email:`c${Date.now()}${Math.random()}@x.com`, phone:'3', passwordHash:'h' }, settings:{ timezone:'Asia/Kolkata' } });

  const cat = await ExpenseCategory.create({ restaurantId: null, name: 'Utilities', kind: 'expense', pnlGroup: 'operating', isDefault: true });

  const expA = await Expense.create({
    restaurantId: rA._id, type: 'expense', amount: 500, paymentMode: 'cash',
    category: cat._id, subCategory: 'Electricity', paidTo: 'BEST',
    approval: { status: 'pending' }, loggedBy: { name: 'Staffer A' },
  });
  const expB = await Expense.create({
    restaurantId: rB._id, type: 'expense', amount: 300, paymentMode: 'cash',
    category: cat._id, subCategory: 'Water', paidTo: 'BMC',
    approval: { status: 'pending' }, loggedBy: { name: 'Staffer B' },
  });

  const g = await RestaurantGroup.create({
    name: 'G', owner: { name: 'G', email: `g${Date.now()}${Math.random()}@x.com`, phone: '9', passwordHash: 'h' },
    branches: [{ restaurantId: rA._id, access: 'full' }, { restaurantId: rB._id, access: 'view' }],
  });

  const user = { role: 'group_owner', chainTier: 'owner', groupId: String(g._id), id: String(g._id) };

  const listRes = mkRes();
  await getGroupApprovals({ user }, listRes, (e) => { throw e; });
  assert.equal(listRes.body.branches.length, 2);
  assert.equal(listRes.body.totalPending, 2);
  const branchA = listRes.body.branches.find((b) => b.restaurantId === String(rA._id));
  assert.equal(branchA.pending.length, 1);
  assert.equal(branchA.pending[0].amount, 500);
  assert.equal(branchA.pending[0].categoryName, 'Utilities');

  // Approve on full-access branch rA
  const approveRes = mkRes();
  await actGroupApproval({ user, params: { rid: String(rA._id), expenseId: String(expA._id) }, body: { action: 'approve' } }, approveRes, (e) => { throw e; });
  assert.equal(approveRes.code, 200);
  assert.equal(approveRes.body.ok, true);
  assert.equal(approveRes.body.status, 'approved');
  const freshA = await Expense.findById(expA._id);
  assert.equal(freshA.approval.status, 'approved');
  // Was hardcoded to the literal string 'Group owner' — a lie the moment chain
  // executives existed. This fixture runs as the chain owner, so the real
  // value is what resolveActor produces for that identity: the group's
  // owner.name ('G' here) plus the 'Owner' title.
  assert.equal(freshA.approval.byName, 'G (Owner)');

  // Act on view-only branch rB → 403, DB unchanged
  const viewRes = mkRes();
  await actGroupApproval({ user, params: { rid: String(rB._id), expenseId: String(expB._id) }, body: { action: 'approve' } }, viewRes, (e) => { throw e; });
  assert.equal(viewRes.code, 403);
  const freshB = await Expense.findById(expB._id);
  assert.equal(freshB.approval.status, 'pending');

  // Act on a non-member restaurant → 403
  const nonMemberRes = mkRes();
  await actGroupApproval({ user, params: { rid: String(rC._id), expenseId: String(expA._id) }, body: { action: 'approve' } }, nonMemberRes, (e) => { throw e; });
  assert.equal(nonMemberRes.code, 403);
});
