import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, OpsProcess, OpsRun, OpsTask, Staff, StaffEmployment, DailyAttendance, loadJudgeInputs;
const rid = new mongoose.Types.ObjectId();
const YMD = '2026-10-20';
const daily = { kind: 'daily' };

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  OpsProcess = (await import('../models/OpsProcess.js')).default;
  OpsRun = (await import('../models/OpsRun.js')).default;
  OpsTask = (await import('../models/OpsTask.js')).default;
  Staff = (await import('../models/Staff.js')).default;
  StaffEmployment = (await import('../models/StaffEmployment.js')).default;
  DailyAttendance = (await import('../models/DailyAttendance.js')).default;
  ({ loadJudgeInputs } = await import('./opsJudgeInputs.service.js'));
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => {
  await Promise.all([OpsProcess, OpsRun, OpsTask, Staff, StaffEmployment, DailyAttendance].map((m) => m.deleteMany({})));
});

const mkStaff = (name, over = {}) => Staff.create({
  restaurantId: rid, name, email: `${name}@x.test`, passwordHash: 'x', role: 'cashier', ...over,
});
const at = (iso) => new Date(iso);

test('a day nobody opened still yields that day\'s checklist items', async () => {
  await OpsProcess.create({ restaurantId: rid, name: 'Open', tasks: [
    { label: 'Open the till', category: 'opening', recurrence: daily },
    { label: 'Wipe counter', category: 'opening', recurrence: daily },
  ] });
  const { items } = await loadJudgeInputs(rid, YMD);
  assert.equal(items.length, 2);
  assert.ok(items.every((i) => i.state === 'pending' && i.ymd === YMD && i.processId));
});

test('materialising a past date twice creates one run', async () => {
  await OpsProcess.create({ restaurantId: rid, name: 'Open', tasks: [{ label: 'A', category: 'opening', recurrence: daily }] });
  await loadJudgeInputs(rid, YMD);
  const { items } = await loadJudgeInputs(rid, YMD);
  assert.equal(await OpsRun.countDocuments({ restaurantId: rid, date: YMD }), 1);
  assert.equal(items.length, 1);
});

test('a staff member who joined after ymd is not on the roster; one who left before is gone too', async () => {
  const early = await mkStaff('early');
  const late = await mkStaff('late');
  const gone = await mkStaff('gone');
  const dutyStart = '09:00'; const dutyEnd = '18:00';
  await StaffEmployment.create({ restaurantId: rid, staffId: early._id, joinedOn: at('2026-01-01'), dutyStart, dutyEnd });
  await StaffEmployment.create({ restaurantId: rid, staffId: late._id, joinedOn: at('2026-10-25'), dutyStart, dutyEnd });
  await StaffEmployment.create({ restaurantId: rid, staffId: gone._id, joinedOn: at('2026-01-01'), exitedOn: at('2026-10-10'), dutyStart, dutyEnd });
  const { roster } = await loadJudgeInputs(rid, YMD);
  assert.deepEqual(roster.map((p) => p.name), ['early']);
  assert.equal(roster[0].staffId, String(early._id));
  assert.equal(roster[0].role, 'cashier');
});

test('staff deactivated before ymd are off the roster, deactivated after are on', async () => {
  await mkStaff('before', { isActive: false, deactivatedAt: at('2026-10-01') });
  await mkStaff('after', { isActive: false, deactivatedAt: at('2026-10-22') });
  await mkStaff('live');
  const { roster } = await loadJudgeInputs(rid, YMD);
  assert.deepEqual(roster.map((p) => p.name).sort(), ['after', 'live']);
});

test('weekly off from DailyAttendance appears in the attendance map, spelled weekly_off', async () => {
  const s = await mkStaff('amit');
  const p = await mkStaff('priya');
  await DailyAttendance.create({ restaurantId: rid, date: new Date('2026-10-20T00:00:00Z'), entries: [
    { staffId: s._id, status: 'week_off' }, { staffId: p._id, status: 'present' },
  ] });
  const { attendance } = await loadJudgeInputs(rid, YMD);
  assert.equal(attendance.get(String(s._id)), 'weekly_off');
  assert.equal(attendance.get(String(p._id)), 'present');
});

test('a task due earlier but flagged on ymd is loaded, with the per-flag submitter', async () => {
  const sub = new mongoose.Types.ObjectId();
  const task = await OpsTask.create({
    restaurantId: rid, title: 'Deep clean', dueYmd: '2026-10-18', dueTime: '18:00', status: 'flagged',
    submittedBy: { userId: sub, name: 'Sub' }, submittedAt: at('2026-10-18T10:00:00Z'),
    history: [
      { at: at('2026-10-18T10:00:00Z'), actor: { kind: 'staff', userId: sub, name: 'Sub' }, action: 'submitted' },
      { at: at('2026-10-20T06:00:00Z'), actor: { kind: 'staff', userId: rid, name: 'Owner' }, action: 'flagged' },
    ],
  });
  // flagged on another day: must not load
  await OpsTask.create({
    restaurantId: rid, title: 'Other', dueYmd: '2026-10-17', status: 'flagged',
    history: [{ at: at('2026-10-19T06:00:00Z'), actor: { kind: 'staff', userId: rid, name: 'O' }, action: 'flagged' }],
  });
  const { items } = await loadJudgeInputs(rid, YMD);
  assert.equal(items.length, 1);
  const [it] = items;
  assert.equal(it.key, String(task._id));
  assert.equal(it.ymd, '2026-10-18');
  assert.equal(it.dueYmd, '2026-10-18');
  assert.equal(it.dueTime, '18:00');
  assert.equal(it.flagHistory.length, 1);
  assert.equal(String(it.flagHistory[0].submitterId), String(sub));
  assert.equal(it.flagHistory[0].submitterName, 'Sub');
  assert.ok(it.submittedAt);
});

test('recurring task for a past date is materialised with its templateId', async () => {
  const OpsTaskTemplate = (await import('../models/OpsTaskTemplate.js')).default;
  const tpl = await OpsTaskTemplate.create({ restaurantId: rid, title: 'Daily fryer', recurrence: daily });
  const { items } = await loadJudgeInputs(rid, YMD);
  assert.equal(items.length, 1);
  assert.equal(String(items[0].templateId), String(tpl._id));
  assert.equal(items[0].source, 'task');
});
