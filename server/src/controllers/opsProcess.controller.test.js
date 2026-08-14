import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import OpsProcess from '../models/OpsProcess.js';
import { listProcesses, createProcess, updateProcess, deleteProcess } from './opsProcess.controller.js';

let mongod;
const RID = new mongoose.Types.ObjectId();
const OTHER_RID = new mongoose.Types.ObjectId();

before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await OpsProcess.deleteMany({}); });

const req = (over = {}) => ({
  user: { id: String(new mongoose.Types.ObjectId()), role: 'owner', restaurantId: String(RID) },
  params: { restaurantId: String(RID) }, body: {}, query: {}, headers: {}, ...over,
});
function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}
const boom = (e) => { throw e; };

const TASK = { label: 'Opening photo', category: 'opening', proof: 'photo', recurrence: { kind: 'daily' } };

test('creates a process with its tasks', async () => {
  const res = mockRes();
  await createProcess(req({ body: { name: 'Daily operations', tasks: [TASK] } }), res, boom);
  assert.equal(res.statusCode, 201);
  const saved = await OpsProcess.findOne({ restaurantId: RID });
  assert.equal(saved.name, 'Daily operations');
  assert.equal(saved.tasks[0].label, 'Opening photo');
});

test('a process without a name is refused', async () => {
  const res = mockRes();
  await createProcess(req({ body: { tasks: [TASK] } }), res, boom);
  assert.equal(res.statusCode, 400);
  assert.equal(await OpsProcess.countDocuments({}), 0);
});

test('a restaurantId in the body cannot redirect the write', async () => {
  const res = mockRes();
  await createProcess(req({ body: { name: 'X', restaurantId: String(OTHER_RID), tasks: [TASK] } }), res, boom);
  assert.equal(await OpsProcess.countDocuments({ restaurantId: OTHER_RID }), 0);
  assert.equal(await OpsProcess.countDocuments({ restaurantId: RID }), 1);
});

test('lists only this outlet processes', async () => {
  await OpsProcess.create({ restaurantId: RID, name: 'Mine', tasks: [TASK] });
  await OpsProcess.create({ restaurantId: OTHER_RID, name: 'Theirs', tasks: [TASK] });
  const res = mockRes();
  await listProcesses(req(), res, boom);
  assert.equal(res.body.processes.length, 1);
  assert.equal(res.body.processes[0].name, 'Mine');
});

test('updates a process and replaces its tasks', async () => {
  const p = await OpsProcess.create({ restaurantId: RID, name: 'X', tasks: [TASK] });
  const res = mockRes();
  await updateProcess(req({
    params: { restaurantId: String(RID), pid: String(p._id) },
    body: { name: 'Renamed', tasks: [{ ...TASK, label: 'Closing clean', category: 'closing' }] },
  }), res, boom);
  const saved = await OpsProcess.findById(p._id);
  assert.equal(saved.name, 'Renamed');
  assert.equal(saved.tasks.length, 1);
  assert.equal(saved.tasks[0].label, 'Closing clean');
});

test("another outlet's process cannot be updated or deleted", async () => {
  const p = await OpsProcess.create({ restaurantId: OTHER_RID, name: 'Theirs', tasks: [TASK] });
  const up = mockRes();
  await updateProcess(req({ params: { restaurantId: String(RID), pid: String(p._id) }, body: { name: 'Hijacked' } }), up, boom);
  assert.equal(up.statusCode, 404);
  const del = mockRes();
  await deleteProcess(req({ params: { restaurantId: String(RID), pid: String(p._id) } }), del, boom);
  assert.equal(del.statusCode, 404);
  assert.equal((await OpsProcess.findById(p._id)).name, 'Theirs');
});

// `phase` is deprecated and optional on TaskSchema now (Task 1's `category`
// replaced it as the real field; review round 2, Critical 2 put `phase`
// back, but only so a LEGACY task keeps validating — it is never required
// and a bad value there is a smaller, unrelated enum failure, not "this task
// is invalid" in the sense this test means). So the fixture leans on the
// field that IS still required: a task with no `category` at all, and no
// `phase` either. That's a genuine schema-level rejection (see
// opsCategories.model.test.js's 'a task with no category is refused'), not
// an accident of a field mongoose no longer looks at.
test('an invalid task is refused whole — no half-saved process', async () => {
  const res = mockRes();
  await createProcess(req({ body: { name: 'X', tasks: [{ label: 'A', recurrence: { kind: 'daily' } }] } }), res, boom);
  assert.equal(res.statusCode, 400);
  assert.equal(await OpsProcess.countDocuments({}), 0);
});

// --- Deviation coverage -----------------------------------------------------
//
// The brief's routes file mounted `validateObjectId` pathlessly via
// `router.use(...)`, which is a documented no-op (a pathless `router.use` runs
// before Express matches the route pattern, so `req.params` is still `{}`).
// These controllers are called directly here, bypassing Express and any route
// middleware entirely, so whatever protects a malformed id must live in the
// controller itself. It does — see `isValidId` in opsProcess.controller.js.

test('a malformed restaurantId does not 500 — listProcesses', async () => {
  const res = mockRes();
  await listProcesses(req({ params: { restaurantId: 'not-an-id' } }), res, boom);
  assert.ok([400, 404].includes(res.statusCode), `expected 400/404, got ${res.statusCode}`);
});

test('a malformed restaurantId does not 500 — createProcess', async () => {
  const res = mockRes();
  await createProcess(req({ params: { restaurantId: 'not-an-id' }, body: { name: 'X', tasks: [TASK] } }), res, boom);
  assert.ok([400, 404].includes(res.statusCode), `expected 400/404, got ${res.statusCode}`);
  assert.equal(await OpsProcess.countDocuments({}), 0);
});

test('a malformed pid does not 500 — updateProcess', async () => {
  const res = mockRes();
  await updateProcess(req({ params: { restaurantId: String(RID), pid: 'not-an-id' }, body: { name: 'X' } }), res, boom);
  assert.ok([400, 404].includes(res.statusCode), `expected 400/404, got ${res.statusCode}`);
});

test('a malformed pid does not 500 — deleteProcess', async () => {
  const res = mockRes();
  await deleteProcess(req({ params: { restaurantId: String(RID), pid: 'not-an-id' } }), res, boom);
  assert.ok([400, 404].includes(res.statusCode), `expected 400/404, got ${res.statusCode}`);
});

// --- Tenant-match fix (beyond the brief) ------------------------------------
//
// The brief gated these routes on bare `authenticate`, with nothing checking
// that the caller's OWN outlet (req.user.restaurantId, from their JWT) is the
// one named in the URL. Every other restaurant-scoped controller in this
// codebase enforces that match explicitly (menu.controller.js's
// assertRestaurantMatch, offer/banner/googleBusiness's assertRestaurantAccess)
// — without it, a staff member logged into RID could read or write OTHER_RID's
// processes just by putting OTHER_RID in the URL, as long as OTHER_RID has the
// ops flag on. The pre-existing "restaurantId in the body cannot redirect the
// write" and "another outlet's process cannot be updated or deleted" tests
// don't catch this: both call the controller with params.restaurantId and
// user.restaurantId already equal, so neither has a caller whose own outlet
// differs from the URL's.

test("a caller cannot list another outlet's processes by changing the URL id", async () => {
  await OpsProcess.create({ restaurantId: OTHER_RID, name: 'Theirs', tasks: [TASK] });
  const res = mockRes();
  // req.user.restaurantId defaults to RID; only the URL param points at OTHER_RID.
  await listProcesses(req({ params: { restaurantId: String(OTHER_RID) } }), res, boom);
  assert.equal(res.statusCode, 403);
});

test("a caller cannot create a process in another outlet by changing the URL id", async () => {
  const res = mockRes();
  await createProcess(req({ params: { restaurantId: String(OTHER_RID) }, body: { name: 'X', tasks: [TASK] } }), res, boom);
  assert.equal(res.statusCode, 403);
  assert.equal(await OpsProcess.countDocuments({ restaurantId: OTHER_RID }), 0);
});

test("a caller cannot update another outlet's process by changing the URL id", async () => {
  const p = await OpsProcess.create({ restaurantId: OTHER_RID, name: 'Theirs', tasks: [TASK] });
  const res = mockRes();
  await updateProcess(req({
    params: { restaurantId: String(OTHER_RID), pid: String(p._id) },
    body: { name: 'Hijacked' },
  }), res, boom);
  assert.equal(res.statusCode, 403);
  assert.equal((await OpsProcess.findById(p._id)).name, 'Theirs');
});

test("a caller cannot delete another outlet's process by changing the URL id", async () => {
  const p = await OpsProcess.create({ restaurantId: OTHER_RID, name: 'Theirs', tasks: [TASK] });
  const res = mockRes();
  await deleteProcess(req({ params: { restaurantId: String(OTHER_RID), pid: String(p._id) } }), res, boom);
  assert.equal(res.statusCode, 403);
  assert.ok(await OpsProcess.findById(p._id));
});

// --- Fail-closed on a missing outlet claim (task-4 review, finding E) ------
//
// `ownsRestaurant` reads `req.user.restaurantId`. A session with none at all
// (rather than one that simply mismatches the URL) must not fall through by
// accident — `!= null` is doing real work in `String(req.user.restaurantId)
// === String(req.params.restaurantId)`, since `String(null)` is the literal
// string "null", not a value that could ever equal a real ObjectId string, so
// this was already correct by inspection. This pins it so a future refactor
// (e.g. switching to `??` somewhere, or comparing before the null check) can't
// silently reopen it.

test('a session with no restaurantId at all is refused, not treated as a match', async () => {
  const res = mockRes();
  await listProcesses(req({ user: { id: String(new mongoose.Types.ObjectId()), role: 'owner', restaurantId: null } }), res, boom);
  assert.equal(res.statusCode, 403);
});

test('a session with restaurantId simply absent (undefined) is refused the same way', async () => {
  const res = mockRes();
  await listProcesses(req({ user: { id: String(new mongoose.Types.ObjectId()), role: 'owner' } }), res, boom);
  assert.equal(res.statusCode, 403);
});
