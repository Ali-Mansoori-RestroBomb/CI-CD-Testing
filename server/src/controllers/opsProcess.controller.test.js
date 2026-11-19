import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import OpsProcess from '../models/OpsProcess.js';
import { listProcesses, createProcess, updateProcess, deleteProcess } from './opsProcess.controller.js';
import { MAX_CATEGORIES } from '../services/opsCategory.service.js';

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

// FINAL REVIEW, finding 1: `categories` carries a schema-level DEFAULT
// (OpsProcess.js) that only applies on Mongoose HYDRATION — `OpsProcess.
// create()` always hydrates, so no fixture built through it can ever tell
// `.lean()` (which skips the default entirely) apart from a real find. A
// pre-migration document — inserted with the raw driver, the same way
// migrate-ops-categories.js's own fixtures are, because `OpsProcess.create()`
// would apply the default before this test could ever see a document that
// predates it — is what actually distinguishes the two: `.lean()` gives
// `categories: undefined`; a hydrated find gives the three seeded defaults.
// The builder renders a Section `<select>` with zero `<option>`s for the
// former, and Save 400s "A process needs at least one section." before the
// migration has even had a chance to run.
test('a legacy process with no `categories` field at all still lists the three default sections', async () => {
  const pid = new mongoose.Types.ObjectId();
  await mongoose.connection.db.collection('opsprocesses').insertOne({
    _id: pid, restaurantId: RID, name: 'Legacy process', isActive: true,
    tasks: [{ _id: new mongoose.Types.ObjectId(), label: 'Old task', phase: 'opening', proof: 'none', recurrence: { kind: 'daily' }, order: 0 }],
  });
  const res = mockRes();
  await listProcesses(req(), res, boom);
  assert.equal(res.statusCode, 200);
  const found = res.body.processes.find((p) => String(p._id) === String(pid));
  assert.ok(found, 'the legacy process is missing from the list entirely');
  assert.deepEqual(
    (found.categories || []).map((c) => c.key),
    ['opening', 'during', 'closing'],
    `expected the three schema defaults, got ${JSON.stringify(found.categories)}`,
  );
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

// FINAL REVIEW, finding 4: the test above only pins the STATUS code, not the
// friendly wording `categoryProblem`'s `missing` branch exists to produce.
// Without that branch, this exact fixture still 400s — it just falls through
// to `doc.validate()`'s raw Mongoose message ("OpsProcess validation failed:
// tasks.0.category: Path `category` is required.") instead of naming the
// count in plain language, and the status-only test above cannot tell the
// difference.
test('a task with no section set gets a friendly message naming the count, not a raw Mongoose path', async () => {
  const res = mockRes();
  await createProcess(req({ body: { name: 'X', tasks: [{ label: 'A', recurrence: { kind: 'daily' } }] } }), res, boom);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, '1 task has no section set.');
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

// --- Task 3: categories and tasks stay consistent ---------------------------
//
// `categories` and `tasks` are both replaced wholesale by the builder in one
// request. A payload that drops a category key some task still points at
// would otherwise save fine and quietly make that task disappear from the
// staff screen — no error anywhere, nothing to grep for. `categoryProblem`
// (opsProcess.controller.js) refuses that at the door instead.
//
// Every fixture below starts from the SAME base process — three default
// categories, two tasks both filed under 'closing' — so each test's outcome
// is attributable to the one thing it changed, not to an incidental
// difference in setup.

const BASE_CATEGORIES = [
  { key: 'opening', label: 'Opening', order: 0 },
  { key: 'during', label: 'During the day', order: 1 },
  { key: 'closing', label: 'Closing', order: 2 },
];

function makeBaseProcess(overrides = {}) {
  return OpsProcess.create({
    restaurantId: RID,
    name: 'Daily ops',
    categories: BASE_CATEGORIES,
    tasks: [
      { label: 'Lock front door', category: 'closing', recurrence: { kind: 'daily' } },
      { label: 'Count till', category: 'closing', recurrence: { kind: 'daily' } },
    ],
    ...overrides,
  });
}

test('a task pointing at a category that does not exist is refused', async () => {
  // THE landmine of this task. A builder that drops a key while keeping the
  // task that uses it would silently make that task vanish from the staff
  // screen. Refusing at the door makes the bad state unrepresentable rather
  // than merely unlikely. Would pass for the wrong reason (e.g. an
  // implementation that 400s on ANY update, or on nothing at all) without the
  // message-content and untouched-on-disk checks below.
  const p = await makeBaseProcess();
  const res = mockRes();
  await updateProcess(req({
    params: { restaurantId: String(RID), pid: String(p._id) },
    body: {
      categories: [{ key: 'opening', label: 'Opening', order: 0 }],
      tasks: [{ label: 'Lock up', category: 'closing', recurrence: { kind: 'daily' } }],
    },
  }), res, boom);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /closing/);
  // Refused WHOLE — the process on disk keeps its original two tasks, not a
  // half-saved write with the orphaned one already committed.
  const onDisk = await OpsProcess.findById(p._id);
  assert.equal(onDisk.tasks.length, 2);
});

test('deleting categories that still hold tasks is refused, with the exact per-section count', async () => {
  // Review round 3, Important 3: `makeBaseProcess()` alone (2 tasks, BOTH
  // orphaned) cannot tell "count of tasks orphaned in this section" apart
  // from "count of all tasks on the process" — they're both 2, so an
  // implementation reporting `doc.tasks.length` instead of the real per-key
  // orphan count would pass undetected. This fixture uses 3 tasks split
  // 1/2 across two DIFFERENT sections being dropped at once, so the two
  // numbers can never coincide: the real implementation names each section
  // with its own count ("1 task ... during", "2 tasks ... closing"); a
  // `doc.tasks.length` implementation would say "3 tasks" for either or
  // both, which never appears in the correct message.
  const p = await OpsProcess.create({
    restaurantId: RID,
    name: 'Daily ops',
    categories: BASE_CATEGORIES,
    tasks: [
      { label: 'Restock counter', category: 'during', recurrence: { kind: 'daily' } },
      { label: 'Lock front door', category: 'closing', recurrence: { kind: 'daily' } },
      { label: 'Count till', category: 'closing', recurrence: { kind: 'daily' } },
    ],
  });
  const res = mockRes();
  await updateProcess(req({
    params: { restaurantId: String(RID), pid: String(p._id) },
    body: { categories: [{ key: 'opening', label: 'Opening', order: 0 }] },
  }), res, boom);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /1 task\b/);
  assert.match(res.body.error, /during/);
  assert.match(res.body.error, /2 tasks\b/);
  assert.match(res.body.error, /closing/);
  // The total task count (3) must never stand in for a per-section count.
  assert.equal(/\b3 tasks\b/.test(res.body.error), false, `message read as a total count: ${res.body.error}`);
  const onDisk = await OpsProcess.findById(p._id);
  assert.equal(onDisk.categories.length, 3); // untouched, not half-saved
});

test('a process cannot be left with zero sections', async () => {
  // Review round 3, Important 2: not incidentally covered by the orphan
  // check — `{ categories: [], tasks: [] }` orphans nothing (there are no
  // tasks left to orphan), so only a direct `cats.length === 0` check pins
  // this. Tasks dropped too, so a 400 here is attributable to the empty
  // categories list alone.
  const p = await makeBaseProcess();
  const res = mockRes();
  await updateProcess(req({
    params: { restaurantId: String(RID), pid: String(p._id) },
    body: { categories: [], tasks: [] },
  }), res, boom);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /at least one/i);
  const onDisk = await OpsProcess.findById(p._id);
  assert.equal(onDisk.categories.length, 3); // untouched, not half-saved
});

test('an empty category can be deleted', async () => {
  // 'during' holds zero tasks. Dropping ONLY 'during' (keeping 'opening' and
  // 'closing', which the two seeded tasks still point at) must succeed — an
  // implementation that refuses any shrink of the categories list, not just
  // one that orphans a task, would wrongly 400 this.
  const p = await makeBaseProcess();
  const res = mockRes();
  await updateProcess(req({
    params: { restaurantId: String(RID), pid: String(p._id) },
    body: {
      categories: [
        { key: 'opening', label: 'Opening', order: 0 },
        { key: 'closing', label: 'Closing', order: 1 },
      ],
    },
  }), res, boom);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.process.categories.map((c) => c.key).sort(), ['closing', 'opening']);
  assert.equal(res.body.process.categories.some((c) => c.key === 'during'), false, 'expected during to be gone');
  // The tasks nobody removed are untouched.
  assert.equal(res.body.process.tasks.length, 2);
});

test('duplicate category keys are refused', async () => {
  // Two categories sharing a key would make one of them unreachable from any
  // task's perspective — Mongoose has no uniqueness constraint on subdocument
  // array elements, so this has to be checked by hand. 'closing' (which the
  // seeded tasks point at) is kept present and un-duplicated, so a failure
  // here is attributable to the duplicate 'opening' key alone, not to an
  // incidental orphan.
  const p = await makeBaseProcess();
  const res = mockRes();
  await updateProcess(req({
    params: { restaurantId: String(RID), pid: String(p._id) },
    body: {
      categories: [
        { key: 'opening', label: 'Opening', order: 0 },
        { key: 'opening', label: 'Also opening', order: 1 },
        { key: 'closing', label: 'Closing', order: 2 },
      ],
    },
  }), res, boom);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /key/i);
  // Minor 2 (review round 3): a bare `.length === 3` here cannot tell saved
  // from not-saved — the rejected payload ALSO has 3 entries (two 'opening's
  // plus 'closing'). Pin the actual keys instead: the base fixture's
  // ['closing', 'during', 'opening'], never a saved duplicate 'opening'.
  const onDisk = await OpsProcess.findById(p._id);
  assert.deepEqual(onDisk.categories.map((c) => c.key).sort(), ['closing', 'during', 'opening']);
});

test('more than MAX_CATEGORIES is refused', async () => {
  const p = await makeBaseProcess();
  const tooMany = Array.from(
    { length: MAX_CATEGORIES + 1 },
    (_, i) => ({ key: `cat-${i}`, label: `Cat ${i}`, order: i }),
  );
  const res = mockRes();
  await updateProcess(req({
    params: { restaurantId: String(RID), pid: String(p._id) },
    // Tasks dropped too (an empty array is still a valid, explicit replace),
    // so a 400 here is attributable to the count alone, not to the seeded
    // tasks orphaning against the new key set.
    body: { categories: tooMany, tasks: [] },
  }), res, boom);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, new RegExp(String(MAX_CATEGORIES)));
  const onDisk = await OpsProcess.findById(p._id);
  assert.equal(onDisk.categories.length, 3); // untouched
});

// FINAL REVIEW, finding 5: a blank section label used to reach the owner as
// raw Mongoose text — "OpsProcess validation failed: categories.0.label:
// Path `label` is required." — the same class of problem a blank TASK label
// already gets a friendly, position-naming message for (OpsBuilder.jsx's
// client-side pre-check). `categoryProblem` now catches it up front, server
// side, the same way it already catches a missing task category.
test('a section with a blank label gets a friendly message naming which one, not raw Mongoose text', async () => {
  const p = await makeBaseProcess();
  const res = mockRes();
  await updateProcess(req({
    params: { restaurantId: String(RID), pid: String(p._id) },
    body: {
      categories: [
        { key: 'opening', label: 'Opening', order: 0 },
        { key: 'during', label: '   ', order: 1 }, // whitespace-only
        { key: 'closing', label: 'Closing', order: 2 },
      ],
      tasks: [],
    },
  }), res, boom);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'Section 2 needs a name before this can be saved.');
  assert.doesNotMatch(res.body.error, /Mongoose|validation failed|Path `/);
  const onDisk = await OpsProcess.findById(p._id);
  assert.equal(onDisk.categories.length, 3); // untouched, not half-saved
});

test('renaming a category leaves every task in it pointing at it', async () => {
  // Keys are generated once and never re-derived from the label
  // (opsCategory.service.js). A bug that regenerated the key from the new
  // label on every write would silently orphan every task still pointing at
  // the OLD key, since categories and tasks are replaced wholesale and this
  // request never resends `tasks` at all — that bug would show up here as a
  // 400 (categoryProblem rejecting the now-orphaned tasks), not as tasks
  // quietly losing their category, so the status-code assertion is not
  // incidental to what this test is checking.
  const p = await makeBaseProcess();
  const res = mockRes();
  await updateProcess(req({
    params: { restaurantId: String(RID), pid: String(p._id) },
    body: {
      categories: [
        { key: 'opening', label: 'Opening', order: 0 },
        { key: 'during', label: 'During the day', order: 1 },
        { key: 'closing', label: 'End of day', order: 2 }, // renamed label, SAME key
      ],
    },
  }), res, boom);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.process.categories.find((c) => c.key === 'closing').label, 'End of day');
  assert.equal(res.body.process.tasks.length, 2);
  assert.equal(res.body.process.tasks.every((t) => t.category === 'closing'), true);
});

// --- Task 3 review round 3, Important 1 -------------------------------------
//
// Every test above calls `updateProcess`. `createProcess` is the OTHER door
// that replaces categories/tasks wholesale — proven completely uncovered by
// the reviewer's mutation: deleting BOTH the `doc.categories = categories`
// wiring and the `categoryProblem` guard from `createProcess` left all 23
// pre-round-3 tests green. Two tests below, targeting the two lines
// separately: one that only the guard call protects (an orphan slips
// through if the guard is gone, regardless of whether categories wiring
// still works), and one that only the wiring protects (custom categories
// never reach the saved document if the assignment is gone, regardless of
// whether the guard still runs against the schema default).

test('createProcess refuses a task pointing at a category that does not exist', async () => {
  const res = mockRes();
  await createProcess(req({
    body: {
      name: 'New process',
      categories: [{ key: 'opening', label: 'Opening', order: 0 }],
      tasks: [{ label: 'Lock up', category: 'closing', recurrence: { kind: 'daily' } }],
    },
  }), res, boom);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /closing/);
  assert.equal(await OpsProcess.countDocuments({}), 0);
});

test('createProcess persists the categories sent in the body, not the schema default', async () => {
  const res = mockRes();
  await createProcess(req({
    body: {
      name: 'Custom sections',
      categories: [
        { key: 'prep', label: 'Prep', order: 0 },
        { key: 'service', label: 'Service', order: 1 },
      ],
      tasks: [{ label: 'Chop veg', category: 'prep', recurrence: { kind: 'daily' } }],
    },
  }), res, boom);
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  const saved = await OpsProcess.findOne({ restaurantId: RID });
  // If `doc.categories = categories` were ever removed, this would silently
  // save the schema's DEFAULT_CATEGORIES (opening/during/closing) instead —
  // still 3 categories, so an assertion on COUNT alone (Minor 2's lesson)
  // would not catch it. Pin the actual keys.
  assert.deepEqual(saved.categories.map((c) => c.key).sort(), ['prep', 'service']);
});

// --- Task 11: optional due-by time per category ------------------------------

test('a category due-by time is saved, reloaded, and cleared by a blank', async () => {
  const p = await makeBaseProcess();
  const withTime = BASE_CATEGORIES.map((c) => (c.key === 'opening' ? { ...c, dueBy: '10:00' } : c));
  const res = mockRes();
  await updateProcess(req({
    params: { restaurantId: String(RID), pid: String(p._id) },
    body: { categories: withTime },
  }), res, boom);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const reloaded = await OpsProcess.findById(p._id);
  assert.equal(reloaded.categories.find((c) => c.key === 'opening').dueBy, '10:00');
  assert.equal(reloaded.categories.find((c) => c.key === 'closing').dueBy, '');

  const cleared = mockRes();
  await updateProcess(req({
    params: { restaurantId: String(RID), pid: String(p._id) },
    body: { categories: BASE_CATEGORIES.map((c) => (c.key === 'opening' ? { ...c, dueBy: '' } : c)) },
  }), cleared, boom);
  assert.equal(cleared.statusCode, 200);
  assert.equal((await OpsProcess.findById(p._id)).categories.find((c) => c.key === 'opening').dueBy, '');
});

test('an invalid due-by time is refused with a plain message and nothing is saved', async () => {
  const p = await makeBaseProcess();
  for (const bad of ['25:00', '9:30', 'noon', '10:60']) {
    const res = mockRes();
    await updateProcess(req({
      params: { restaurantId: String(RID), pid: String(p._id) },
      body: { categories: BASE_CATEGORIES.map((c) => (c.key === 'opening' ? { ...c, dueBy: bad } : c)) },
    }), res, boom);
    assert.equal(res.statusCode, 400, bad);
    assert.equal(res.body.error, 'Use a time like 09:30', bad);
  }
  assert.equal((await OpsProcess.findById(p._id)).categories.find((c) => c.key === 'opening').dueBy, '');
});

test('createProcess also refuses an invalid due-by time', async () => {
  const res = mockRes();
  await createProcess(req({
    body: {
      name: 'X',
      categories: [{ key: 'prep', label: 'Prep', order: 0, dueBy: '25:00' }],
      tasks: [{ label: 'Chop', category: 'prep', recurrence: { kind: 'daily' } }],
    },
  }), res, boom);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'Use a time like 09:30');
  assert.equal(await OpsProcess.countDocuments({}), 0);
});
