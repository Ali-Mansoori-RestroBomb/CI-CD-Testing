import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import ChainTarget from '../models/ChainTarget.js';
import ChainAuditLog from '../models/ChainAuditLog.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import { decideTarget, deleteTarget } from './groupTarget.controller.js';
import { canAccessGroupPath } from '../config/groupModules.js';

let mongod;
let groupId;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await ChainTarget.deleteMany({});
  await ChainAuditLog.deleteMany({});
  await RestaurantGroup.deleteMany({});
  const g = await RestaurantGroup.create({
    name: 'Nine Teas',
    owner: { name: 'Owner', email: `o${Date.now()}@t.com`, phone: '9000000000', passwordHash: 'x' },
    branches: [],
  });
  groupId = g._id;
});

const ownerReq = (tid, body = {}) => ({
  user: { groupId: String(groupId), role: 'group_owner', id: String(groupId) },
  params: { tid: String(tid) }, body, headers: {},
});
function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}
const boom = (e) => { throw e; };

const seedProposal = () => ChainTarget.create({
  groupId, metric: 'foodCostPct', scope: 'chain', value: 30,
  pending: { value: 27, proposedByName: 'Priya', note: 'tighter' },
});

test('approving promotes the proposal and clears it', async () => {
  const t = await seedProposal();
  const res = mockRes();
  await decideTarget(ownerReq(t._id, { action: 'approve' }), res, boom);
  assert.equal(res.statusCode, 200);
  const row = await ChainTarget.findById(t._id);
  assert.equal(row.value, 27);
  assert.equal(row.pending, null);
});

test('rejecting drops the proposal and leaves the live target alone', async () => {
  const t = await seedProposal();
  await decideTarget(ownerReq(t._id, { action: 'reject' }), mockRes(), boom);
  const row = await ChainTarget.findById(t._id);
  assert.equal(row.value, 30);
  assert.equal(row.pending, null);
});

test('a second decision on the same proposal is told it is no longer pending', async () => {
  const t = await seedProposal();
  await decideTarget(ownerReq(t._id, { action: 'approve' }), mockRes(), boom);
  const res = mockRes();
  await decideTarget(ownerReq(t._id, { action: 'approve' }), res, boom);
  assert.equal(res.statusCode, 404);
  // And exactly one audit row for the one decision that actually happened.
  assert.equal(await ChainAuditLog.countDocuments({ groupId, action: 'target.approved' }), 1);
});

test('a bad action is a 400 and changes nothing', async () => {
  const t = await seedProposal();
  const res = mockRes();
  await decideTarget(ownerReq(t._id, { action: 'maybe' }), res, boom);
  assert.equal(res.statusCode, 400);
  assert.equal((await ChainTarget.findById(t._id)).pending.value, 27);
});

test('a target belonging to another group cannot be decided', async () => {
  const other = await ChainTarget.create({
    groupId: new mongoose.Types.ObjectId(), metric: 'revenue', scope: 'chain',
    value: 1, pending: { value: 2 },
  });
  const res = mockRes();
  await decideTarget(ownerReq(other._id, { action: 'approve' }), res, boom);
  assert.equal(res.statusCode, 404);
  assert.equal((await ChainTarget.findById(other._id)).pending.value, 2);
});

test('the audit records the value that was actually approved or rejected', async () => {
  const a = await seedProposal();
  await decideTarget(ownerReq(a._id, { action: 'approve' }), mockRes(), boom);
  const approved = await ChainAuditLog.findOne({ groupId, action: 'target.approved' });
  assert.equal(approved.amount, 27);

  await ChainTarget.updateOne({ _id: a._id }, { $set: { pending: { value: 19 } } });
  await decideTarget(ownerReq(a._id, { action: 'reject' }), mockRes(), boom);
  const rejected = await ChainAuditLog.findOne({ groupId, action: 'target.rejected' });
  assert.equal(rejected.amount, 19);
});

test('deleting removes the target and records it', async () => {
  const t = await seedProposal();
  const res = mockRes();
  await deleteTarget(ownerReq(t._id), res, boom);
  assert.equal(res.body.ok, true);
  assert.equal(await ChainTarget.findById(t._id), null);
  assert.equal(await ChainAuditLog.countDocuments({ groupId, action: 'target.cleared' }), 1);
});

test("deleting another group's target does nothing", async () => {
  const other = await ChainTarget.create({ groupId: new mongoose.Types.ObjectId(), metric: 'revenue', scope: 'chain', value: 1 });
  const res = mockRes();
  await deleteTarget(ownerReq(other._id), res, boom);
  assert.equal(res.statusCode, 404);
  assert.ok(await ChainTarget.findById(other._id));
});

// ── The gate that is the whole point of the design ───────────────────────────

test('finance:approve does NOT open the target decision route', () => {
  // The CFO holds finance:approve for expenses. If target approval rode on it,
  // they would approve their own proposals and the gate would be decorative.
  const path = '/group/finance/targets/6a0e8bdc35155700d62aef1a/decision';
  assert.equal(canAccessGroupPath(['finance', 'finance:approve'], path, 'POST'), false);
});

test('no tick list at all opens the target decision or delete routes', () => {
  const path = '/group/finance/targets/6a0e8bdc35155700d62aef1a/decision';
  const del = '/group/finance/targets/6a0e8bdc35155700d62aef1a';
  for (const perms of [['finance'], ['finance', 'finance:targets'], ['overview', 'reports', 'finance', 'marketing', 'offers', 'branches']]) {
    assert.equal(canAccessGroupPath(perms, path, 'POST'), false);
    assert.equal(canAccessGroupPath(perms, del, 'DELETE'), false);
  }
});

test('the id-less targets route stays open to the finance module', () => {
  assert.equal(canAccessGroupPath(['finance'], '/group/finance/targets', 'GET'), true);
  assert.equal(canAccessGroupPath(['finance'], '/group/finance/targets', 'PUT'), true);
  assert.equal(canAccessGroupPath(['finance:targets'], '/group/finance/targets', 'GET'), true);
  // View-only on targets is not a licence to write one.
  assert.equal(canAccessGroupPath(['finance:targets'], '/group/finance/targets', 'PUT'), false);
});
