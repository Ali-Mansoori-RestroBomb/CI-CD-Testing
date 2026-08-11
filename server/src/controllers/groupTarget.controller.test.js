import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import ChainTarget from '../models/ChainTarget.js';
import ChainAuditLog from '../models/ChainAuditLog.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import { listTargets, upsertTarget } from './groupTarget.controller.js';

let mongod;
let groupId;
const RID_A = new mongoose.Types.ObjectId();
const RID_B = new mongoose.Types.ObjectId();
const RID_C = new mongoose.Types.ObjectId(); // view-only — a franchise unit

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
    branches: [
      { restaurantId: RID_A, access: 'full' },
      { restaurantId: RID_B, access: 'full' },
      { restaurantId: RID_C, access: 'view' },
    ],
  });
  groupId = g._id;
});

const ownerReq = (body = {}) => ({ user: { groupId: String(groupId), role: 'group_owner', id: String(groupId) }, body, params: {}, headers: {} });
// A real ObjectId, not the literal 'm1' — resolveActor's fallback (no matching
// GroupMember doc) still writes this into ObjectId-typed fields on ChainTarget
// (pending.proposedBy) and ChainAuditLog (actor.id); a non-ObjectId string
// throws a CastError there, same as it would for a malformed token in prod.
const CFO_ID = new mongoose.Types.ObjectId();
const cfoReq = (body = {}) => ({
  user: { groupId: String(groupId), role: 'group_member', id: String(CFO_ID), groupMemberId: String(CFO_ID), groupPerms: ['finance'] },
  body, params: {}, headers: {},
});

function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}
const boom = (e) => { throw e; };

test('the owner writes a target that is active immediately', async () => {
  const res = mockRes();
  await upsertTarget(ownerReq({ metric: 'foodCostPct', scope: 'chain', value: 30 }), res, boom);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, 'active');
  const row = await ChainTarget.findOne({ groupId, metric: 'foodCostPct' });
  assert.equal(row.value, 30);
  assert.equal(row.pending, null);
});

test('an executive writes a proposal, not an active target', async () => {
  const res = mockRes();
  await upsertTarget(cfoReq({ metric: 'foodCostPct', scope: 'chain', value: 28, note: 'Q3 push' }), res, boom);
  assert.equal(res.body.status, 'pending');
  const row = await ChainTarget.findOne({ groupId, metric: 'foodCostPct' });
  assert.equal(row.value, null);
  assert.equal(row.pending.value, 28);
  assert.equal(row.pending.note, 'Q3 push');
});

test("an executive's proposal never overwrites the live target", async () => {
  await upsertTarget(ownerReq({ metric: 'foodCostPct', scope: 'chain', value: 30 }), mockRes(), boom);
  await upsertTarget(cfoReq({ metric: 'foodCostPct', scope: 'chain', value: 22 }), mockRes(), boom);
  const row = await ChainTarget.findOne({ groupId, metric: 'foodCostPct' });
  assert.equal(row.value, 30);
  assert.equal(row.pending.value, 22);
});

test('a second write replaces the first rather than creating a duplicate row', async () => {
  await upsertTarget(ownerReq({ metric: 'revenue', scope: 'chain', value: 25000 }), mockRes(), boom);
  await upsertTarget(ownerReq({ metric: 'revenue', scope: 'chain', value: 27000 }), mockRes(), boom);
  const rows = await ChainTarget.find({ groupId, metric: 'revenue' });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].value, 27000);
});

test('a chain target and a branch override coexist as separate rows', async () => {
  await upsertTarget(ownerReq({ metric: 'revenue', scope: 'chain', value: 25000 }), mockRes(), boom);
  await upsertTarget(ownerReq({ metric: 'revenue', scope: 'branch', restaurantId: String(RID_A), value: 40000 }), mockRes(), boom);
  const rows = await ChainTarget.find({ groupId, metric: 'revenue' }).sort({ scope: 1 });
  assert.equal(rows.length, 2);
});

test('a branch that is not in this group is refused', async () => {
  const res = mockRes();
  const stranger = new mongoose.Types.ObjectId();
  await upsertTarget(ownerReq({ metric: 'revenue', scope: 'branch', restaurantId: String(stranger), value: 100 }), res, boom);
  assert.equal(res.statusCode, 403);
  assert.equal(await ChainTarget.countDocuments({}), 0);
});

test('a view-only branch cannot take a per-branch override', async () => {
  // RID_C is a real branch of this group, just not a `full`-access one — a
  // franchise unit. The membership check alone would let this through;
  // actGroupApproval's access check is what actually refuses it.
  const res = mockRes();
  await upsertTarget(ownerReq({ metric: 'revenue', scope: 'branch', restaurantId: String(RID_C), value: 100 }), res, boom);
  assert.equal(res.statusCode, 403);
  assert.equal(await ChainTarget.countDocuments({}), 0);
});

test('an unknown metric is a 400, not a stored row', async () => {
  const res = mockRes();
  await upsertTarget(ownerReq({ metric: 'vibes', scope: 'chain', value: 1 }), res, boom);
  assert.equal(res.statusCode, 400);
  assert.equal(await ChainTarget.countDocuments({}), 0);
});

test('a ratio target above 100 percent is refused', async () => {
  const res = mockRes();
  await upsertTarget(ownerReq({ metric: 'foodCostPct', scope: 'chain', value: 150 }), res, boom);
  assert.equal(res.statusCode, 400);
});

test('a negative or non-numeric target is refused', async () => {
  for (const bad of [-5, 'lots', null]) {
    const res = mockRes();
    await upsertTarget(ownerReq({ metric: 'revenue', scope: 'chain', value: bad }), res, boom);
    assert.equal(res.statusCode, 400, `value ${bad} should be refused`);
  }
});

test('a boolean target is refused, not coerced to 0 or 1', async () => {
  // Number(true) === 1 — without an explicit typeof guard this silently
  // stores a valid-looking target.
  const res = mockRes();
  await upsertTarget(ownerReq({ metric: 'revenue', scope: 'chain', value: true }), res, boom);
  assert.equal(res.statusCode, 400);
  assert.equal(await ChainTarget.countDocuments({}), 0);
});

test('every write records exactly one audit row, with the right action', async () => {
  await upsertTarget(ownerReq({ metric: 'revenue', scope: 'chain', value: 25000 }), mockRes(), boom);
  await upsertTarget(cfoReq({ metric: 'foodCostPct', scope: 'chain', value: 28 }), mockRes(), boom);
  // ChainAuditLog has no `timestamps: true` — its own clock field is `at`, not
  // `createdAt`. Sorting on a field the schema never sets leaves order
  // undefined; `at` is what actually orders these chronologically.
  const rows = await ChainAuditLog.find({ groupId }).sort({ at: 1 });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].action, 'target.set');
  assert.equal(rows[0].target.type, 'target');
  assert.equal(rows[0].amount, 25000);
  assert.equal(rows[1].action, 'target.proposed');
});

test('the list returns this group only', async () => {
  await upsertTarget(ownerReq({ metric: 'revenue', scope: 'chain', value: 25000 }), mockRes(), boom);
  await ChainTarget.create({ groupId: new mongoose.Types.ObjectId(), metric: 'revenue', scope: 'chain', value: 999 });
  const res = mockRes();
  await listTargets(ownerReq(), res, boom);
  assert.equal(res.body.targets.length, 1);
  assert.equal(res.body.targets[0].value, 25000);
  assert.ok(res.body.metrics.length >= 9);
});
