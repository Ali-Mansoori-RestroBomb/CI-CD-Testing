import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import OpsProcess from '../models/OpsProcess.js';
import OpsRun from '../models/OpsRun.js';
import { getToday, tickEntry } from './opsRun.controller.js';

let mongod;
const RID = new mongoose.Types.ObjectId();
const OTHER_RID = new mongoose.Types.ObjectId();
const STAFF = new mongoose.Types.ObjectId();

before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await OpsProcess.deleteMany({}); await OpsRun.deleteMany({}); });

const req = (over = {}) => ({
  user: { id: String(STAFF), name: 'Ramesh', role: 'supervisor', restaurantId: String(RID) },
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

const T = (over = {}) => ({ label: 'Opening photo', phase: 'opening', proof: 'none', recurrence: { kind: 'daily' }, ...over });

test("today materialises the day's runs on first open", async () => {
  await seed([T()]);
  const res = mockRes();
  await getToday(req(), res, boom);
  assert.equal(res.body.runs.length, 1);
  assert.equal(res.body.runs[0].entries[0].label, 'Opening photo');
  assert.equal(await OpsRun.countDocuments({}), 1);
});

test('today shows another outlet nothing', async () => {
  await seed([T()], OTHER_RID);
  const res = mockRes();
  await getToday(req(), res, boom);
  assert.equal(res.body.runs.length, 0);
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

test("a run belonging to another outlet cannot be ticked", async () => {
  const p = await seed([T()], OTHER_RID);
  const run = await OpsRun.create({
    restaurantId: OTHER_RID, processId: p._id, date: '2026-08-12',
    entries: [{ taskId: p.tasks[0]._id, label: 'Opening photo', phase: 'opening', proof: 'none' }],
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
