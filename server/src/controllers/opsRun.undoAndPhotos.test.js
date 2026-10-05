import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import OpsProcess from '../models/OpsProcess.js';
import OpsRun from '../models/OpsRun.js';
import Staff from '../models/Staff.js';
import Restaurant from '../models/Restaurant.js';
import { getToday, tickEntry, undoEntry, entryPhotos, MAX_ENTRY_PHOTOS } from './opsRun.controller.js';
import { normaliseRunEntries } from '../services/opsCompliance.service.js';

/**
 * 9T-23 (undo a tick) and 9T-24 (several photos per checklist task).
 */

let mongod;
const RID = new mongoose.Types.ObjectId();
const STAFF = new mongoose.Types.ObjectId();
const OTHER_STAFF = new mongoose.Types.ObjectId();
const todayIST = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Promise.all([OpsProcess.deleteMany({}), OpsRun.deleteMany({}), Staff.deleteMany({}), Restaurant.deleteMany({})]);
  await Staff.create({ _id: STAFF, restaurantId: RID, name: 'Ramesh', role: 'cashier', passwordHash: 'x', phone: '9000000001' });
  await Staff.create({ _id: OTHER_STAFF, restaurantId: RID, name: 'Suresh', role: 'cashier', passwordHash: 'x', phone: '9000000002' });
});

const asUser = (id, role = 'cashier') => ({ id: String(id), role, restaurantId: String(RID) });
const req = (over = {}) => ({
  user: asUser(STAFF),
  params: { restaurantId: String(RID) }, body: {}, query: { date: todayIST() }, headers: {}, ...over,
});
function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}
const boom = (e) => { throw e; };

async function openToday(task = {}) {
  await OpsProcess.create({
    restaurantId: RID, name: 'Daily operations',
    tasks: [{ label: 'Counter clean', category: 'opening', proof: 'photo', recurrence: { kind: 'daily' }, ...task }],
  });
  const res = mockRes();
  await getToday(req(), res, boom);
  const run = res.body.runs[0];
  return { runId: run.id, taskId: run.entries[0].taskId };
}

async function tick(ids, body, user = asUser(STAFF)) {
  const res = mockRes();
  await tickEntry(req({ user, params: { restaurantId: String(RID), ...ids }, body }), res, boom);
  return res;
}
async function undo(ids, user = asUser(STAFF)) {
  const res = mockRes();
  await undoEntry(req({ user, params: { restaurantId: String(RID), ...ids } }), res, boom);
  return res;
}

// ── 9T-24: several photos ────────────────────────────────────────────────────

test('a photo task keeps every photo supplied, first one mirrored into photoUrl', async () => {
  const ids = await openToday();
  const res = await tick(ids, { photoUrls: ['https://x/a.jpg', 'https://x/b.jpg', 'https://x/a.jpg'] });
  assert.equal(res.statusCode, 200);
  const e = (await OpsRun.findById(ids.runId).lean()).entries[0];
  assert.deepEqual(e.photoUrls, ['https://x/a.jpg', 'https://x/b.jpg']); // de-duplicated, order kept
  assert.equal(e.photoUrl, 'https://x/a.jpg');
});

test('an older client sending only photoUrl still completes the task', async () => {
  const ids = await openToday();
  const res = await tick(ids, { photoUrl: 'https://x/only.jpg' });
  assert.equal(res.statusCode, 200);
  const e = (await OpsRun.findById(ids.runId).lean()).entries[0];
  assert.deepEqual(e.photoUrls, ['https://x/only.jpg']);
});

test('an empty photo list is still refused for a photo task', async () => {
  const ids = await openToday();
  const res = await tick(ids, { photoUrls: ['', '   '] });
  assert.equal(res.statusCode, 400);
});

test('more than the cap is refused', async () => {
  const ids = await openToday();
  const urls = Array.from({ length: MAX_ENTRY_PHOTOS + 1 }, (_, i) => `https://x/${i}.jpg`);
  const res = await tick(ids, { photoUrls: urls });
  assert.equal(res.statusCode, 400);
});

test('a run ticked before photoUrls existed still reads as having its photo', async () => {
  const ids = await openToday();
  // Raw write of the legacy shape: photoUrl only, no photoUrls at all.
  await OpsRun.collection.updateOne(
    { _id: new mongoose.Types.ObjectId(ids.runId) },
    { $set: { 'entries.0.status': 'done', 'entries.0.photoUrl': 'https://x/legacy.jpg' }, $unset: { 'entries.0.photoUrls': '' } },
  );
  const res = mockRes();
  await getToday(req(), res, boom);
  assert.deepEqual(res.body.runs[0].entries[0].photoUrls, ['https://x/legacy.jpg']);
  assert.equal(res.body.runs[0].entries[0].photoUrl, 'https://x/legacy.jpg');

  const run = await OpsRun.findById(ids.runId).lean();
  const items = normaliseRunEntries([run], todayIST());
  assert.deepEqual(items[0].photoUrls, ['https://x/legacy.jpg']);
});

test('entryPhotos prefers the list and falls back to the single field', () => {
  assert.deepEqual(entryPhotos({ photoUrls: ['a', 'b'], photoUrl: 'a' }), ['a', 'b']);
  assert.deepEqual(entryPhotos({ photoUrl: 'z' }), ['z']);
  assert.deepEqual(entryPhotos({ photoUrls: [], photoUrl: '' }), []);
});

// ── 9T-23: undo ──────────────────────────────────────────────────────────────

test('the person who ticked it can undo it, which clears note and photos', async () => {
  const ids = await openToday();
  await tick(ids, { photoUrls: ['https://x/a.jpg', 'https://x/b.jpg'] });
  const res = await undo(ids);
  assert.equal(res.statusCode, 200);
  const e = (await OpsRun.findById(ids.runId).lean()).entries[0];
  assert.equal(e.status, 'pending');
  assert.equal(e.doneBy, null);
  assert.equal(e.doneByName, '');
  assert.equal(e.photoUrl, '');
  assert.deepEqual(e.photoUrls, []);

  // And it can be done again with the right photo.
  const again = await tick(ids, { photoUrls: ['https://x/right.jpg'] });
  assert.equal(again.statusCode, 200);
});

test("a colleague cannot undo someone else's tick", async () => {
  const ids = await openToday();
  await tick(ids, { photoUrls: ['https://x/a.jpg'] });
  const res = await undo(ids, asUser(OTHER_STAFF));
  assert.equal(res.statusCode, 403);
  assert.equal((await OpsRun.findById(ids.runId).lean()).entries[0].status, 'done');
});

test("a manager can undo anyone's tick", async () => {
  const ids = await openToday();
  await tick(ids, { photoUrls: ['https://x/a.jpg'] });
  const res = await undo(ids, asUser(new mongoose.Types.ObjectId(), 'manager'));
  assert.equal(res.statusCode, 200);
});

test('a past day cannot be undone — the log is closed once the day is', async () => {
  const ids = await openToday();
  await tick(ids, { photoUrls: ['https://x/a.jpg'] });
  await OpsRun.updateOne({ _id: ids.runId }, { $set: { date: '2026-01-01' } });
  const res = await undo(ids, asUser(new mongoose.Types.ObjectId(), 'owner'));
  assert.equal(res.statusCode, 400);
  assert.equal((await OpsRun.findById(ids.runId).lean()).entries[0].status, 'done');
});

test('a pending task has nothing to undo', async () => {
  const ids = await openToday();
  const res = await undo(ids);
  assert.equal(res.statusCode, 400);
});

test('a system-completed task cannot be undone by hand', async () => {
  const ids = await openToday({ proof: 'none' });
  await OpsRun.updateOne({ _id: ids.runId }, { $set: { 'entries.0.status': 'done', 'entries.0.auto': true } });
  const res = await undo(ids, asUser(new mongoose.Types.ObjectId(), 'owner'));
  assert.equal(res.statusCode, 400);
});

test('undo refuses another outlet', async () => {
  const ids = await openToday();
  await tick(ids, { photoUrls: ['https://x/a.jpg'] });
  const res = mockRes();
  await undoEntry(req({
    user: { ...asUser(STAFF), restaurantId: String(new mongoose.Types.ObjectId()) },
    params: { restaurantId: String(RID), ...ids },
  }), res, boom);
  assert.equal(res.statusCode, 403);
});

test("today's payload tells each caller whether THEY may undo", async () => {
  const ids = await openToday();
  await tick(ids, { photoUrls: ['https://x/a.jpg'] });
  const mine = mockRes();
  await getToday(req(), mine, boom);
  assert.equal(mine.body.runs[0].entries[0].canUndo, true);
  const theirs = mockRes();
  await getToday(req({ user: asUser(OTHER_STAFF) }), theirs, boom);
  assert.equal(theirs.body.runs[0].entries[0].canUndo, false);
});
