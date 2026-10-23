import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let Session, mongoServer, OpsRun, planReminders, runReminders, OpsReminderLog, OpsTask, OpsProcess, Staff, Notification, StaffDeviceToken, __setMessaging;
const rid = new mongoose.Types.ObjectId();
const YMD = '2026-10-20';
const at = (hhmm) => new Date(`${YMD}T${hhmm}:00+05:30`);
const sid = () => String(new mongoose.Types.ObjectId());

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  ({ planReminders, runReminders } = await import('./opsReminder.service.js'));
  OpsReminderLog = (await import('../models/OpsReminderLog.js')).default;
  Session = (await import('../models/Session.js')).default;
  OpsRun = (await import('../models/OpsRun.js')).default;
  OpsTask = (await import('../models/OpsTask.js')).default;
  OpsProcess = (await import('../models/OpsProcess.js')).default;
  Staff = (await import('../models/Staff.js')).default;
  Notification = (await import('../models/Notification.js')).default;
  StaffDeviceToken = (await import('../models/StaffDeviceToken.js')).default;
  ({ __setMessaging } = await import('./fcm.service.js'));
});
after(async () => { __setMessaging(null); await mongoose.disconnect(); await mongoServer.stop(); });

const A = sid(); const B = sid(); const M = sid();
const roster = [
  { staffId: A, name: 'A', role: 'cashier' },
  { staffId: B, name: 'B', role: 'cashier' },
  { staffId: M, name: 'M', role: 'manager' },
];
const mine = { kind: 'staff', staffId: A };
const item = (over = {}) => ({ itemRef: 'task:1', label: 'Clean', assignee: mine, dueYmd: YMD, dueTime: '10:00', done: false, ...over });
const plan = (items, over = {}) => planReminders({ items, roster, attendance: new Map(), managers: [M], now: at('09:47'), ...over });

test('15 minutes out: due_soon to the assignee only', () => {
  assert.deepEqual(plan([item()]), [{ itemRef: 'task:1', staffId: A, kind: 'due_soon' }]);
});

test('past due: overdue to assignee and manager', () => {
  const r = plan([item()], { now: at('10:02') });
  assert.deepEqual(r.map((x) => [x.staffId, x.kind]).sort(), [[A, 'overdue'], [M, 'overdue']].sort());
});

test('overdue window: 59 min past due still pings, 61 does not', () => {
  assert.equal(plan([item()], { now: at('10:59') }).filter((x) => x.kind === 'overdue').length, 2);
  assert.deepEqual(plan([item()], { now: at('11:01') }), []);
});

test('off-today assignee gets no overdue ping but the manager does (R20)', () => {
  const r = plan([item()], { now: at('10:02'), attendance: new Map([[A, 'absent']]) });
  assert.deepEqual(r, [{ itemRef: 'task:1', staffId: M, kind: 'overdue' }]);
});

test('more than 15 minutes out: nothing', () => {
  assert.deepEqual(plan([item()], { now: at('09:40') }), []);
});

test('done item: nothing', () => {
  assert.deepEqual(plan([item({ done: true })], { now: at('10:02') }), []);
});

test('item with no due time: nothing', () => {
  assert.deepEqual(plan([item({ dueTime: '' })], { now: at('10:02') }), []);
});

test('unassigned item: nothing', () => {
  assert.deepEqual(plan([item({ assignee: { kind: 'role', role: '' } })], { now: at('10:02') }), []);
});

test('role item: on-duty role members only; week-off member excluded', () => {
  const r = plan([item({ assignee: { kind: 'role', role: 'cashier' } })], { attendance: new Map([[B, 'weekly_off']]) });
  assert.deepEqual(r, [{ itemRef: 'task:1', staffId: A, kind: 'due_soon' }]);
});

test('named assignee who is off today is not pinged', () => {
  assert.deepEqual(plan([item()], { attendance: new Map([[A, 'leave']]) }), []);
});

// ---- runReminders (DB) ----
let sentMessages;
const fakeMessaging = { async sendEachForMulticast({ tokens, notification }) {
  sentMessages.push({ tokens, notification });
  return { responses: tokens.map(() => ({ success: true })) };
} };

beforeEach(async () => {
  sentMessages = [];
  __setMessaging(fakeMessaging);
  await Promise.all([OpsReminderLog, OpsTask, OpsProcess, Staff, Notification, StaffDeviceToken, OpsRun, Session].map((m) => m.deleteMany({})));
});

const mkStaff = async (name, role) => {
  const s = await Staff.create({ restaurantId: rid, name, email: `${name}@x.test`, passwordHash: 'x', role });
  await Session.create({ userId: s._id, userModel: 'Staff', restaurantId: rid, tokenHash: `s-${name}` });
  await StaffDeviceToken.create({ restaurantId: rid, staffId: s._id, token: `tok-${name}`, sessionId: `s-${name}` });
  return s;
};
const mkTask = (a) => OpsTask.create({ restaurantId: rid, title: 'Clean', dueYmd: YMD, dueTime: '10:00', assignee: { kind: 'staff', staffId: a._id } });

test('runReminders: once per item per person, then nothing on the same minute', async () => {
  const a = await mkStaff('a', 'cashier');
  await mkStaff('m', 'manager');
  await mkTask(a);

  assert.equal((await runReminders(rid, at('09:47'))).sent, 1);
  assert.deepEqual(sentMessages.map((x) => x.tokens), [['tok-a']]);
  assert.equal((await runReminders(rid, at('09:47'))).sent, 0);

  assert.equal((await runReminders(rid, at('10:02'))).sent, 2); // assignee + manager
  assert.equal((await runReminders(rid, at('10:03'))).sent, 0);
});

test('runReminders: overdue with no manager on duty rings the owner dashboard, once', async () => {
  const a = await mkStaff('a', 'cashier');
  await mkTask(a);
  const r = await runReminders(rid, at('10:02'));
  assert.equal(r.sent, 1);
  assert.equal(r.ownerAlerts, 1);
  const n = await Notification.find({ restaurantId: rid, type: 'ops_overdue' }).lean();
  assert.equal(n.length, 1);
  assert.deepEqual(n[0].audienceRoles, ['owner']);
  assert.equal((await runReminders(rid, at('10:07'))).ownerAlerts, 0);
});

test('runReminders: owner fallback respects the 60 min window', async () => {
  const a = await mkStaff('a', 'cashier');
  await mkTask(a);
  assert.equal((await runReminders(rid, at('11:01'))).ownerAlerts, 0);
  assert.equal((await runReminders(rid, at('10:59'))).ownerAlerts, 1);
});

test('runReminders: checklist entries use category dueBy, skip auto, ref is run:<runId>:<taskId>', async () => {
  const a = await mkStaff('a', 'cashier');
  const { materialiseAll } = await import('./opsRun.service.js');
  await OpsProcess.create({
    restaurantId: rid, name: 'Open',
    categories: [{ key: 'opening', label: 'Opening', dueBy: '10:00' }, { key: 'closing', label: 'Closing', dueBy: '' }],
    tasks: [
      { label: 'Open till', category: 'opening', recurrence: { kind: 'daily' }, assignee: { kind: 'staff', staffId: a._id } },
      { label: 'Auto check', category: 'opening', recurrence: { kind: 'daily' }, assignee: { kind: 'staff', staffId: a._id } },
      { label: 'Lock up', category: 'closing', recurrence: { kind: 'daily' }, assignee: { kind: 'staff', staffId: a._id } },
    ],
  });
  await materialiseAll(rid, YMD);
  const run = await OpsRun.findOne({ restaurantId: rid, date: YMD });
  run.entries.find((e) => e.label === 'Auto check').auto = true; // same category and dueBy as 'Open till'
  await run.save();

  await runReminders(rid, at('09:47'));
  const logs = await OpsReminderLog.find({ restaurantId: rid }).lean();
  const open = run.entries.find((e) => e.label === 'Open till');
  assert.equal(logs.length, 1); // 'Auto check' skipped, 'Lock up' has no dueBy
  assert.equal(logs[0].itemRef, `run:${run._id}:${open.taskId}`);
  assert.equal(String(logs[0].staffId), String(a._id));
});
