import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import OpsProcess from '../models/OpsProcess.js';
import OpsRun from '../models/OpsRun.js';
import Staff from '../models/Staff.js';
import Restaurant from '../models/Restaurant.js';
import { getToday, tickEntry } from './opsRun.controller.js';

let mongod;
const RID = new mongoose.Types.ObjectId();
const OTHER_RID = new mongoose.Types.ObjectId();
const STAFF = new mongoose.Types.ObjectId();

before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Promise.all([
    OpsProcess.deleteMany({}), OpsRun.deleteMany({}), Staff.deleteMany({}), Restaurant.deleteMany({}),
  ]);
  // A real Staff row behind the default `req()` user below — matching what a
  // real staff JWT actually carries (see opsRun.controller.js's
  // resolveActorName docblock: `authenticate` never puts `.name` on
  // `req.user`). Every test that ticks through the default `req()` now
  // exercises the genuine DB-lookup path rather than a name the token could
  // never actually supply.
  await Staff.create({ _id: STAFF, restaurantId: RID, name: 'Ramesh', role: 'supervisor', passwordHash: 'x', phone: '9000000001' });
});

const req = (over = {}) => ({
  // No `.name` — a real staff JWT (auth.controller.js's `signToken`) never
  // carries one. `doneByName` is resolved from the `Staff` row above instead.
  user: { id: String(STAFF), role: 'supervisor', restaurantId: String(RID) },
  params: { restaurantId: String(RID) }, body: {}, query: { date: '2026-08-12' }, headers: {}, ...over,
});
function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}
const boom = (e) => { throw e; };

const seed = (tasks, restaurantId = RID) =>
  OpsProcess.create({ restaurantId, name: 'Daily operations', tasks });

const T = (over = {}) => ({ label: 'Opening photo', category: 'opening', proof: 'none', recurrence: { kind: 'daily' }, ...over });

test("today materialises the day's runs on first open", async () => {
  await seed([T()]);
  const res = mockRes();
  await getToday(req(), res, boom);
  assert.equal(res.body.runs.length, 1);
  assert.equal(res.body.runs[0].entries[0].label, 'Opening photo');
  assert.equal(await OpsRun.countDocuments({}), 1);
});

test("today carries each entry's section deadline as dueBy", async () => {
  await OpsProcess.create({
    restaurantId: RID, name: 'Daily operations', tasks: [T()],
    categories: [{ key: 'opening', label: 'Opening', order: 0, dueBy: '10:30' }],
  });
  const res = mockRes();
  await getToday(req(), res, boom);
  assert.equal(res.body.runs[0].entries[0].dueBy, '10:30');
});

test('today shows another outlet nothing', async () => {
  await seed([T()], OTHER_RID);
  const res = mockRes();
  await getToday(req(), res, boom);
  assert.equal(res.body.runs.length, 0);
});

// FINAL REVIEW, finding 1: getToday's own `processes` query used `.lean()`,
// which skips the schema-level DEFAULT on `categories` (OpsProcess.js) —
// a default that only applies on hydration. A pre-migration process (raw-
// inserted, since `OpsProcess.create()` would apply the default before this
// test could see a document that predates it) has no `categories` field on
// disk. The run's entry below carries `category: 'opening'` but, on purpose,
// no `categoryLabel` snapshot of its own — the shape a run built before
// per-entry label-snapshotting existed would have — so getToday's fallback
// (`process?.categories?.find(...)?.label`) is the ONLY thing that can supply
// a human label. With `.lean()`, that lookup finds nothing and getToday falls
// all the way through to the bare, lowercase KEY as the reported label.
test('a legacy process with no `categories` field still resolves a proper label for an entry with only a category key', async () => {
  const pid = new mongoose.Types.ObjectId();
  const taskId = new mongoose.Types.ObjectId();
  await mongoose.connection.db.collection('opsprocesses').insertOne({
    _id: pid, restaurantId: RID, name: 'Legacy process', isActive: true,
    tasks: [{ _id: taskId, label: 'Opening photo', category: 'opening', proof: 'none', recurrence: { kind: 'daily' }, order: 0 }],
  });
  const run = await OpsRun.create({
    restaurantId: RID, processId: pid, date: '2026-08-12',
    entries: [{ taskId, label: 'Opening photo', category: 'opening', proof: 'none' }],
  });
  const res = mockRes();
  await getToday(req(), res, boom);
  const found = res.body.runs.find((r) => r.id === String(run._id));
  assert.ok(found, 'the legacy process\'s run is missing from today entirely');
  assert.equal(
    found.entries[0].categoryLabel,
    'Opening',
    `expected the humanised default label, got ${JSON.stringify(found.entries[0].categoryLabel)}`,
  );
});

test('ticking records who did it and when', async () => {
  const p = await seed([T()]);
  await getToday(req(), mockRes(), boom);
  const run = await OpsRun.findOne({ processId: p._id });
  const res = mockRes();
  await tickEntry(req({
    params: { restaurantId: String(RID), runId: String(run._id), taskId: String(run.entries[0].taskId) },
  }), res, boom);
  const after = await OpsRun.findById(run._id);
  assert.equal(after.entries[0].status, 'done');
  assert.equal(String(after.entries[0].doneBy), String(STAFF));
  assert.equal(after.entries[0].doneByName, 'Ramesh');
  assert.ok(after.entries[0].doneAt);
  assert.equal(after.entries[0].auto, false);
});

test('a photo-proof task cannot be completed without one', async () => {
  const p = await seed([T({ proof: 'photo' })]);
  await getToday(req(), mockRes(), boom);
  const run = await OpsRun.findOne({ processId: p._id });
  const res = mockRes();
  await tickEntry(req({
    params: { restaurantId: String(RID), runId: String(run._id), taskId: String(run.entries[0].taskId) },
  }), res, boom);
  assert.equal(res.statusCode, 400);
  assert.equal((await OpsRun.findById(run._id)).entries[0].status, 'pending');
});

test('a photo-proof task completes when a photo is supplied', async () => {
  const p = await seed([T({ proof: 'photo' })]);
  await getToday(req(), mockRes(), boom);
  const run = await OpsRun.findOne({ processId: p._id });
  await tickEntry(req({
    params: { restaurantId: String(RID), runId: String(run._id), taskId: String(run.entries[0].taskId) },
    body: { photoUrl: 'https://cdn.example/opening.jpg' },
  }), mockRes(), boom);
  const after = await OpsRun.findById(run._id);
  assert.equal(after.entries[0].status, 'done');
  assert.equal(after.entries[0].photoUrl, 'https://cdn.example/opening.jpg');
});

test('a note-proof task cannot be completed with an empty note', async () => {
  const p = await seed([T({ proof: 'note' })]);
  await getToday(req(), mockRes(), boom);
  const run = await OpsRun.findOne({ processId: p._id });
  const res = mockRes();
  await tickEntry(req({
    params: { restaurantId: String(RID), runId: String(run._id), taskId: String(run.entries[0].taskId) },
    body: { note: '   ' },
  }), res, boom);
  assert.equal(res.statusCode, 400);
});

test('an auto-satisfied task cannot be ticked by a person', async () => {
  // If a human can tick it anyway, the signal is decoration and the record
  // stops meaning anything.
  const p = await seed([T({ autoSource: 'stock_submitted' })]);
  await getToday(req(), mockRes(), boom);
  const run = await OpsRun.findOne({ processId: p._id });
  const res = mockRes();
  await tickEntry(req({
    params: { restaurantId: String(RID), runId: String(run._id), taskId: String(run.entries[0].taskId) },
  }), res, boom);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /system/i);
  assert.equal((await OpsRun.findById(run._id)).entries[0].status, 'pending');
});

// task-7 review, Important 2: getToday's own entry projection dropped
// autoSource, so a task fed by a signal that had not fired yet arrived at the
// client as { status: 'pending', auto: false } — identical to an ordinary
// hand-tickable task. The client rendered a "Mark done" button for it, and
// tickEntry (the test above) 400s that exact click. This is the fix for
// where the client actually gets to find out, before that click happens.
test("today's entry for a not-yet-fired auto task still says which signal will complete it", async () => {
  await seed([T({ autoSource: 'stock_submitted' })]);
  const res = mockRes();
  await getToday(req(), res, boom);
  const entry = res.body.runs[0].entries[0];
  assert.equal(entry.status, 'pending');
  assert.equal(entry.auto, false);
  assert.equal(entry.autoSource, 'stock_submitted');
});

test("today's entry for an ordinary task carries no autoSource", async () => {
  await seed([T()]);
  const res = mockRes();
  await getToday(req(), res, boom);
  assert.equal(res.body.runs[0].entries[0].autoSource, null);
});

// task-7 review, round 3: `materialiseRun` upserts with `$setOnInsert`, so a
// run that already exists on disk is never rebuilt — a run materialised
// before autoSource-snapshotting existed permanently has entries with no
// `autoSource` of their own. Without a fallback, that resurrects Important
// 2's exact bug for every run created before this deploy: the client renders
// a button for a system-fed task, and tickEntry 400s it. Constructed here by
// writing a run's entry directly (bypassing buildEntries entirely), the same
// way "a run belonging to another outlet cannot be ticked" below does —
// exactly what a pre-fix `$setOnInsert` would have written.
test("a legacy run's entry falls back to the live task's autoSource when its own snapshot has none", async () => {
  const p = await seed([T({ autoSource: 'stock_submitted' })]); // T()'s default category is 'opening'
  const legacyRun = await OpsRun.create({
    restaurantId: RID, processId: p._id, date: '2026-08-12',
    // No `autoSource` field at all — and, since review round 2's Critical 1
    // made `category`/`categoryLabel` optional again, none of those either —
    // the exact shape buildEntries wrote before this feature existed.
    entries: [{ taskId: p.tasks[0]._id, label: 'Opening photo', proof: 'none' }],
  });
  const res = mockRes();
  await getToday(req(), res, boom);
  const run = res.body.runs.find((r) => r.id === String(legacyRun._id));
  assert.equal(run.entries[0].autoSource, 'stock_submitted');
  // Review round 3, Minor 3: this fixture — entry with no category snapshot
  // AND no deprecated `phase`, live task WITH a category — is exactly the
  // one that isolates the live-task fallback LAYER (as opposed to the
  // `phase`-snapshot layer, covered separately below). Nothing here asserted
  // on `.category` before; deleting `liveTask?.category ||` from getToday
  // reddened nothing.
  assert.equal(run.entries[0].category, 'opening');
  assert.equal(run.entries[0].categoryLabel, 'Opening');
  // The legacy run itself is untouched on disk — this is a read-time
  // fallback, not a backfill (the brief for this fix forbids rebuilding
  // existing runs; `$setOnInsert` stays exactly as strict as before).
  const onDisk = await OpsRun.findById(legacyRun._id);
  assert.equal(onDisk.entries[0].autoSource, undefined);
});

test("a legacy run's entry keeps its OWN autoSource when it has one, even if the live task's differs", async () => {
  // The snapshot must stay authoritative once it exists — the whole reason
  // label/category/proof/autoSource are snapshotted at all (task-7 review,
  // Important 2's docblock) is that a task edited later must not rewrite
  // what an old run's entry already says happened.
  const p = await seed([T({ autoSource: 'stock_submitted' })]);
  const run = await OpsRun.create({
    restaurantId: RID, processId: p._id, date: '2026-08-12',
    entries: [{ taskId: p.tasks[0]._id, label: 'Opening photo', category: 'opening', categoryLabel: 'Opening', proof: 'none', autoSource: 'waste_logged' }],
  });
  const res = mockRes();
  await getToday(req(), res, boom);
  const returned = res.body.runs.find((r) => r.id === String(run._id));
  assert.equal(returned.entries[0].autoSource, 'waste_logged');
});

test("a run belonging to another outlet cannot be ticked", async () => {
  const p = await seed([T()], OTHER_RID);
  const run = await OpsRun.create({
    restaurantId: OTHER_RID, processId: p._id, date: '2026-08-12',
    entries: [{ taskId: p.tasks[0]._id, label: 'Opening photo', category: 'opening', categoryLabel: 'Opening', proof: 'none' }],
  });
  const res = mockRes();
  await tickEntry(req({
    params: { restaurantId: String(RID), runId: String(run._id), taskId: String(run.entries[0].taskId) },
  }), res, boom);
  assert.equal(res.statusCode, 404);
  assert.equal((await OpsRun.findById(run._id)).entries[0].status, 'pending');
});

test('an unknown taskId on a real run is a 404', async () => {
  const p = await seed([T()]);
  await getToday(req(), mockRes(), boom);
  const run = await OpsRun.findOne({ processId: p._id });
  const res = mockRes();
  await tickEntry(req({
    params: { restaurantId: String(RID), runId: String(run._id), taskId: String(new mongoose.Types.ObjectId()) },
  }), res, boom);
  assert.equal(res.statusCode, 404);
});

// DEVIATION from the brief (per instruction): the brief's getToday fell back
// to today's date on ANY value that failed a shape-only regex, silently
// accepting a shape-valid but impossible date like '2026-02-30' and going on
// to materialise + store a run under it. `isValidYmd` (opsRecurrence.service.js)
// does the same round-trip check `appliesOn` already relies on, so an
// impossible date is refused with 400 rather than quietly stored.
test('an impossible date is refused, not silently stored', async () => {
  await seed([T()]);
  const res = mockRes();
  await getToday(req({ query: { date: '2026-02-30' } }), res, boom);
  assert.equal(res.statusCode, 400);
  assert.equal(await OpsRun.countDocuments({}), 0);
});

// ---------------------------------------------------------------- task-5
// review, finding A (Critical): attribution must survive a token that
// carries no `.name` — the real shape every staff and owner token has.

test("a staff member's real name is looked up, even though their token carries none", async () => {
  // A distinct staff member from the default `req()`'s — deliberately
  // 'cashier', one of the roles requireOpsAccess just admitted, and one the
  // Staff schema's own comment says is likely to have signed in by phone
  // with no email at all. No email set here either, on purpose.
  const cashier = await Staff.create({ restaurantId: RID, name: 'Priya', role: 'cashier', passwordHash: 'x', phone: '9000000002' });
  const p = await seed([T()]);
  await getToday(req(), mockRes(), boom);
  const run = await OpsRun.findOne({ processId: p._id });
  await tickEntry(req({
    user: { id: String(cashier._id), role: 'cashier', restaurantId: String(RID) },
    params: { restaurantId: String(RID), runId: String(run._id), taskId: String(run.entries[0].taskId) },
  }), mockRes(), boom);
  const after = await OpsRun.findById(run._id);
  assert.equal(after.entries[0].doneByName, 'Priya');
});

test("an owner's real name is looked up from the restaurant, not a Staff row", async () => {
  const restaurant = await Restaurant.create({
    name: 'Owner Test Cafe', slug: 'owner-test-' + Date.now() + Math.random().toString(36).slice(2, 6),
    owner: { name: 'Sahil Shah', email: `owner${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
  });
  const p = await seed([T()], restaurant._id);
  const ownerReq = (over = {}) => ({
    user: { id: String(restaurant._id), role: 'owner', restaurantId: String(restaurant._id) },
    params: { restaurantId: String(restaurant._id) }, body: {}, query: { date: '2026-08-12' }, headers: {}, ...over,
  });
  await getToday(ownerReq(), mockRes(), boom);
  const run = await OpsRun.findOne({ processId: p._id });
  await tickEntry(ownerReq({
    params: { restaurantId: String(restaurant._id), runId: String(run._id), taskId: String(run.entries[0].taskId) },
  }), mockRes(), boom);
  const after = await OpsRun.findById(run._id);
  assert.equal(after.entries[0].doneByName, 'Sahil Shah');
});

test("falls back to the token's email when no staff record matches", async () => {
  const p = await seed([T()]);
  await getToday(req(), mockRes(), boom);
  const run = await OpsRun.findOne({ processId: p._id });
  await tickEntry(req({
    // A well-formed but unknown staff id — Staff.findById resolves to null.
    user: { id: String(new mongoose.Types.ObjectId()), role: 'supervisor', restaurantId: String(RID), email: 'ghost@x.com' },
    params: { restaurantId: String(RID), runId: String(run._id), taskId: String(run.entries[0].taskId) },
  }), mockRes(), boom);
  const after = await OpsRun.findById(run._id);
  assert.equal(after.entries[0].doneByName, 'ghost@x.com');
});

// ---------------------------------------------------------------- task-5
// review, finding B (Important): a controller-level tenant check, mirroring
// opsProcess.controller.js's `ownsRestaurant`, independent of the route
// chain's `requireOutletMatch`. Called directly (no Express, no route
// middleware) — exactly the vector a route-level test can never cover.

test("today refuses a caller whose own outlet differs from the URL", async () => {
  const res = mockRes();
  // req.user.restaurantId stays RID (the caller's own outlet); only the URL
  // asks for OTHER_RID.
  await getToday(req({ params: { restaurantId: String(OTHER_RID) } }), res, boom);
  assert.equal(res.statusCode, 403);
});

test("ticking refuses a caller whose own outlet differs from the URL", async () => {
  const res = mockRes();
  // Well-formed but arbitrary ids — ownsRestaurant must refuse before
  // OpsRun.findOne is ever reached, real run or not.
  await tickEntry(req({
    params: {
      restaurantId: String(OTHER_RID),
      runId: String(new mongoose.Types.ObjectId()),
      taskId: String(new mongoose.Types.ObjectId()),
    },
  }), res, boom);
  assert.equal(res.statusCode, 403);
});

// ---------------------------------------------------------------- review,
// Critical 1: `category`/`categoryLabel` were `required: true` on
// EntrySchema. `tickEntry` loads the run via `OpsRun.findOne` (no
// validation on read) then mutates one field and calls `run.save()`, which
// validates the WHOLE document — every entry, not just the one being
// ticked. A run that predates this feature (inserted with the raw driver,
// the same way real pre-migration data and the migration's own fixtures
// are) has no `category`/`categoryLabel` at all, so the save 500s and the
// tick is silently lost — for every run created in the window between this
// code deploying and someone running the migration, not just old ones.
// ---------------------------------------------------------------- task-3:
// getToday's entry projection now carries category/categoryLabel instead of
// phase. Those two fields stay optional on EntrySchema (review round 2,
// Critical 1) for the same reason autoSource does — a run materialised
// before this deploy, or in the window before migrate-ops-categories.js
// actually runs against this restaurant, has neither. Unlike autoSource,
// though, the CLIENT GROUPS THE STAFF CHECKLIST BY THIS EXACT FIELD — a bare
// `category: e.category` would land such an entry in an unnamed section, or
// drop it, for every run that predates the migration.
//
// The task behind this entry is deliberately deleted from the live process
// before calling getToday, so the live-task layer of the fallback (already
// proven by the autoSource test above) cannot be what saves this test —
// only the entry's own deprecated `phase` can. `phase` is raw-inserted via
// the native driver the same way the Critical-1 test above does:
// `OpsRun.create` would silently strip an undeclared `phase` field, because
// (unlike OpsProcess.TaskSchema) EntrySchema has never re-declared it — see
// migrate-ops-categories.js's "raw driver throughout" note.
//
// Review round 3, Minor 4: `e.get('phase')` IS an entry-level snapshot —
// exactly the same kind of "what this run recorded" fact `category` is —
// so it must rank ABOVE the live task's CURRENT (mutable) category, not
// below it, matching the comment's own snapshot rule. This test alone
// can't tell the two orderings apart (the task here is deleted, so
// `liveTask?.category` is unavailable either way); the next test pins the
// ordering directly by leaving the task alive with a DIFFERENT category.

test("a legacy run's entry with no category, categoryLabel, or matching live task falls back to a usable category from its deprecated phase", async () => {
  const p = await seed([T({ category: 'closing' })]);
  const deletedTaskId = p.tasks[0]._id;
  // The task itself is gone — only the process's categories[] survive — so
  // `liveTasks.get(taskId)` misses and the live-task fallback layer cannot
  // supply a category either.
  p.tasks = [];
  await p.save();

  const { insertedId: runId } = await mongoose.connection.db.collection('opsruns').insertOne({
    restaurantId: RID, processId: p._id, date: '2026-08-12',
    entries: [{
      taskId: deletedTaskId, label: 'Lock up', phase: 'closing',
      proof: 'none', status: 'pending', auto: false,
    }],
  });
  const res = mockRes();
  await getToday(req(), res, boom);
  const run = res.body.runs.find((r) => r.id === String(runId));
  assert.equal(run.entries[0].category, 'closing');
  assert.equal(run.entries[0].categoryLabel, 'Closing');
  // Read-time fallback, not a backfill — the run on disk is untouched.
  const onDisk = await OpsRun.findById(runId);
  assert.equal(onDisk.entries[0].category, undefined);
});

test("a legacy run's entry keeps its OWN category snapshot when it has one, even if the live task's differs", async () => {
  // The snapshot must stay authoritative once it exists — same rule as
  // label/proof/autoSource: a task edited later must not rewrite what an
  // old run's entry already says happened.
  const p = await seed([T({ category: 'closing' })]);
  const run = await OpsRun.create({
    restaurantId: RID, processId: p._id, date: '2026-08-12',
    entries: [{
      taskId: p.tasks[0]._id, label: 'Opening photo',
      category: 'opening', categoryLabel: 'Opening', proof: 'none',
    }],
  });
  const res = mockRes();
  await getToday(req(), res, boom);
  const returned = res.body.runs.find((r) => r.id === String(run._id));
  assert.equal(returned.entries[0].category, 'opening');
  assert.equal(returned.entries[0].categoryLabel, 'Opening');
});

// ---------------------------------------------------------------- FINAL
// REVIEW, finding 2: every fixture above (and every one of the 23 tests this
// file had before this review) gives the live process a category label EQUAL
// to the entry's own snapshot — DEFAULT_CATEGORIES seeds 'opening' ->
// 'Opening' and every fixture leaves it there, so `e.categoryLabel ||
// process?.categories?.find(...)?.label` and a bare
// `process?.categories?.find(...)?.label` (with the snapshot term deleted)
// return the exact same string. Deleting `e.categoryLabel ||` from
// opsRun.controller.js left all 23 green. The spec's headline promise —
// OpsRun.js:9-16's "history cannot be rewritten" — is about exactly the case
// no fixture here creates: the LIVE category renamed to something DIFFERENT
// after a run has already materialised. This is the only test in the file
// where the live label and the snapshot label disagree by the time getToday
// runs, so it is the only one that can tell which layer actually won.
test("renaming a category after a run has materialised does not change what getToday reports for that run", async () => {
  const p = await seed([T()]); // T()'s default category is 'opening'
  await getToday(req(), mockRes(), boom); // materialises today's run; entry.categoryLabel snapshots 'Opening'

  // Rename the LIVE category — the entire point of a stable `key` (task 1)
  // and the snapshot-at-materialisation rule (task 2) is that this must not
  // rewrite what an already-materialised run says.
  p.categories[0].label = 'Morning Setup';
  await p.save();

  const res = mockRes();
  await getToday(req(), res, boom);
  const entry = res.body.runs[0].entries[0];
  assert.equal(entry.category, 'opening');
  assert.equal(entry.categoryLabel, 'Opening', 'a live rename rewrote an already-materialised run\'s reported label');
});

test("a legacy run's entry's own deprecated phase outranks the live task's CURRENT category, when the task has since been re-categorised", async () => {
  // Review round 3, Minor 4: pins the ordering directly. The task's LIVE
  // category is 'closing' (it was re-categorised at some point after this
  // run happened); the entry's raw legacy `phase` says the run recorded
  // 'opening' at materialisation time. A getToday that ranked the live
  // task above the entry's own `phase` snapshot would report 'closing' —
  // the task's current section — instead of what this run actually says
  // happened. Swapping the two terms in getToday's fallback expression
  // must redden exactly this test.
  const p = await seed([T({ category: 'closing' })]); // the task's CURRENT category
  const taskId = p.tasks[0]._id;
  const { insertedId: runId } = await mongoose.connection.db.collection('opsruns').insertOne({
    restaurantId: RID, processId: p._id, date: '2026-08-12',
    entries: [{
      taskId, label: 'Opening photo', phase: 'opening', // what the run recorded
      proof: 'none', status: 'pending', auto: false,
    }],
  });
  const res = mockRes();
  await getToday(req(), res, boom);
  const run = res.body.runs.find((r) => r.id === String(runId));
  assert.equal(run.entries[0].category, 'opening');
  assert.equal(run.entries[0].categoryLabel, 'Opening');
});

test('a legacy entry with no category snapshot at all can still be ticked', async () => {
  const p = await seed([T()]);
  const { insertedId: runId } = await mongoose.connection.db.collection('opsruns').insertOne({
    restaurantId: RID, processId: p._id, date: '2026-08-12',
    entries: [{ taskId: p.tasks[0]._id, label: 'Opening photo', proof: 'none', status: 'pending', auto: false }],
  });
  const res = mockRes();
  await tickEntry(req({
    params: { restaurantId: String(RID), runId: String(runId), taskId: String(p.tasks[0]._id) },
  }), res, boom);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const after = await OpsRun.findById(runId);
  assert.equal(after.entries[0].status, 'done');
});
