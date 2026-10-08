import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import ChainTarget from '../models/ChainTarget.js';
import ChainAuditLog from '../models/ChainAuditLog.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import { decideTarget, deleteTarget } from './groupTarget.controller.js';
import { canAccessGroupPath } from '../config/groupModules.js';
import app from '../app.js';
import { routeHandlerNames } from '../config/routeCoverage.js';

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
  user: { groupId: String(groupId), role: 'group_owner', chainTier: 'owner', id: String(groupId) },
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

test('the approve pipeline update actually casts updatedBy to an ObjectId', async () => {
  // The approve branch writes via an aggregation-PIPELINE $set, which — unlike
  // a plain-object $set — Mongoose does NOT schema-cast. Reading back through
  // a hydrated document (ChainTarget.findById without .lean()) would mask a
  // regression here, because Mongoose re-casts a valid-looking string back to
  // an ObjectId on the way OUT too. .lean() bypasses that and returns exactly
  // what is stored on disk, which is the only way this assertion can fail if
  // the explicit cast in the controller is ever removed.
  const t = await seedProposal();
  await decideTarget(ownerReq(t._id, { action: 'approve' }), mockRes(), boom);
  const row = await ChainTarget.findById(t._id).lean();
  assert.ok(
    row.updatedBy instanceof mongoose.Types.ObjectId,
    `updatedBy should be an ObjectId, got ${typeof row.updatedBy}: ${row.updatedBy}`
  );
});

test('rejecting drops the proposal and leaves the live target alone', async () => {
  const t = await seedProposal();
  await decideTarget(ownerReq(t._id, { action: 'reject' }), mockRes(), boom);
  const row = await ChainTarget.findById(t._id);
  assert.equal(row.value, 30);
  assert.equal(row.pending, null);
});

test('rejecting re-stamps updatedBy/updatedByName instead of leaving a stale attribution', async () => {
  // Seed as if a PRIOR write had stamped a different name here — reproduces
  // "the console shows the reject's timestamp attributed to whoever last
  // approved" if the reject branch skips updatedBy/updatedByName. The row
  // DOES change (updatedAt moves via schema timestamps) and the owner IS who
  // changed it, so all three fields must agree after a reject too.
  const t = await ChainTarget.create({
    groupId, metric: 'foodCostPct', scope: 'chain', value: 30,
    updatedBy: new mongoose.Types.ObjectId(), updatedByName: 'A Previous Owner',
    pending: { value: 27, proposedByName: 'Priya', note: 'tighter' },
  });
  await decideTarget(ownerReq(t._id, { action: 'reject' }), mockRes(), boom);
  const row = await ChainTarget.findById(t._id).lean();
  assert.equal(row.updatedByName, 'Owner'); // RestaurantGroup.owner.name from beforeEach
  assert.equal(String(row.updatedBy), String(groupId));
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

test('two simultaneous decisions on the same proposal produce exactly one winner', async () => {
  // The plan's constraint: "Two tabs deciding the same proposal at once must
  // produce exactly one winner, one honest 404, and exactly one audit row."
  // Fired via Promise.all (not awaited sequentially) so both findOneAndUpdate
  // calls are genuinely in flight against MongoDB at once — the atomicity
  // guarantee under test lives in the filter (`pending: { $ne: null }`), not
  // in JS's single-threaded scheduling. Which one wins is not deterministic,
  // so only the invariant is asserted, never a specific winner — both calls
  // use 'approve' so the assertion doesn't also have to account for which
  // action happened to win.
  const t = await seedProposal();
  const resA = mockRes();
  const resB = mockRes();
  await Promise.all([
    decideTarget(ownerReq(t._id, { action: 'approve' }), resA, boom),
    decideTarget(ownerReq(t._id, { action: 'approve' }), resB, boom),
  ]);

  const codes = [resA.statusCode, resB.statusCode].sort((a, b) => a - b);
  assert.deepEqual(codes, [200, 404], `expected exactly one 200 and one 404, got ${codes}`);
  assert.equal(
    await ChainAuditLog.countDocuments({ groupId, action: /^target\.(approved|rejected)$/ }),
    1
  );

  const row = await ChainTarget.findById(t._id);
  assert.equal(row.value, 27);
  assert.equal(row.pending, null);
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

test('a mangled double-slash path is still refused, not silently exposed', () => {
  // The OWNER_ONLY entry used to require [^/]+ — a non-empty id segment — so
  // an empty one (a double slash) slipped past it entirely. Not exploitable
  // in the real app (Express's own :tid matcher and requireChainOwner both
  // still refuse it independently), but gate 1 should not depend on either
  // of those to be correct on its own.
  const mangled = '/group/finance/targets//decision';
  assert.equal(canAccessGroupPath(['finance', 'finance:approve'], mangled, 'POST'), false);
});

test('requireChainOwner is actually wired into the live route stack, not just refused by path shape', () => {
  // canAccessGroupPath (every test above this one) only proves the URL SHAPE
  // is refused via groupModules' OWNER_ONLY list — it says nothing about
  // which middleware Express actually runs for the matching route. Swapping
  // ownerGate for chainGate on these two routes in group.routes.js leaves
  // every test above this one green, because the path itself never moved.
  // This is the test that would catch that mistake: it walks the LIVE router
  // stack and fails if requireChainOwner isn't actually in it.
  const decision = routeHandlerNames(app, '/api/v1/group/finance/targets/:tid/decision', 'POST');
  const del = routeHandlerNames(app, '/api/v1/group/finance/targets/:tid', 'DELETE');
  assert.ok(decision, 'POST .../decision route not found in the live router stack');
  assert.ok(del, 'DELETE .../:tid route not found in the live router stack');
  assert.ok(
    decision.includes('requireChainOwner'),
    `decision route stack was [${decision.join(', ')}] — requireChainOwner missing`
  );
  assert.ok(
    del.includes('requireChainOwner'),
    `delete route stack was [${del.join(', ')}] — requireChainOwner missing`
  );
});
