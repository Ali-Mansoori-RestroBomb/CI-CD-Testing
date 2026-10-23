import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, UtilityBill, BillOccurrence, BillReminderLog, Notification, RestaurantGroup, GroupMember;
let planBillReminders, runBillReminders, reminderCopy, __setBillReminderDeps;
let rid, bill;
let memberPushes;

// Bill due 2026-10-26; three days before is 2026-10-23.
const DUE = '2026-10-26';
const ist = (ymd, hhmm) => new Date(`${ymd}T${hhmm}:00+05:30`);

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'billReminderTest' });
  Restaurant = (await import('../../models/Restaurant.js')).default;
  UtilityBill = (await import('../../models/UtilityBill.js')).default;
  BillOccurrence = (await import('../../models/BillOccurrence.js')).default;
  BillReminderLog = (await import('../../models/BillReminderLog.js')).default;
  Notification = (await import('../../models/Notification.js')).default;
  RestaurantGroup = (await import('../../models/RestaurantGroup.js')).default;
  GroupMember = (await import('../../models/GroupMember.js')).default;
  ({ planBillReminders, runBillReminders, reminderCopy, __setBillReminderDeps } = await import('./billReminder.service.js'));
  await Promise.all([BillOccurrence.init(), BillReminderLog.init()]);
});
after(async () => { __setBillReminderDeps(null); await mongoose.disconnect(); await mongod.stop(); });

beforeEach(async () => {
  await Promise.all([Restaurant, UtilityBill, BillOccurrence, BillReminderLog, Notification, RestaurantGroup, GroupMember]
    .map((M) => M.deleteMany({})));
  memberPushes = [];
  __setBillReminderDeps({ sendPushToGroupMember: async (memberId, payload) => { memberPushes.push({ memberId: String(memberId), ...payload }); } });
  const r = await Restaurant.create({
    name: 'Vasai', owner: { name: 'o', email: 'o@x.com', phone: '1', passwordHash: 'h' }, flags: { utilityBills: true },
  });
  rid = r._id;
  bill = await UtilityBill.create({
    restaurantId: rid, name: 'MSEB', kind: 'electricity', cycle: 'monthly', dueDay: 26,
    usualAmount: 4200, expenseCategoryId: new mongoose.Types.ObjectId(), startsOn: '2026-01-01',
  });
});

const occ = (o = {}) => ({ _id: new mongoose.Types.ObjectId(), dueDate: DUE, status: 'open', ...o });

describe('planBillReminders (pure)', () => {
  it('nothing before 09:00', () => {
    assert.deepEqual(planBillReminders({ occurrences: [occ()], todayYmd: '2026-10-23', hhmm: '08:59' }), []);
  });
  it('09:00 three days before -> one before_3d bill_due', () => {
    const o = occ();
    const plan = planBillReminders({ occurrences: [o], todayYmd: '2026-10-23', hhmm: '09:00' });
    assert.equal(plan.length, 1);
    assert.equal(plan[0].slot, 'before_3d');
    assert.equal(plan[0].type, 'bill_due');
    assert.equal(plan[0].occ, o);
  });
  it('overdue slot -> bill_overdue; paid/skipped -> nothing', () => {
    const plan = planBillReminders({
      occurrences: [occ(), occ({ status: 'paid' }), occ({ status: 'skipped' })], todayYmd: '2026-10-28', hhmm: '10:00',
    });
    assert.deepEqual(plan.map((p) => [p.slot, p.type]), [['overdue:2026-10-28', 'bill_overdue']]);
  });
});

describe('reminderCopy', () => {
  it('exact strings', () => {
    assert.equal(reminderCopy({ slot: 'before_3d', name: 'MSEB', amount: 4200, outlet: 'Vasai' }).body, 'MSEB due in 3 days — ₹4,200, Vasai');
    assert.equal(reminderCopy({ slot: 'before_3d', name: 'MSEB', amount: 4200, outlet: 'Vasai' }).title, 'Bill reminder');
    assert.equal(reminderCopy({ slot: 'due_day', name: 'MSEB', amount: 4200, outlet: 'Vasai' }).body, 'MSEB is due today — ₹4,200, Vasai');
    assert.equal(reminderCopy({ slot: 'before_3d', name: 'MSEB', amount: null, outlet: 'Vasai' }).body, 'MSEB due in 3 days — Vasai');
    assert.equal(reminderCopy({ slot: 'due_day', name: 'MSEB', amount: null, outlet: 'Vasai' }).body, 'MSEB is due today — Vasai');
    const o1 = reminderCopy({ slot: 'overdue:2026-10-27', name: 'MSEB', amount: 4200, outlet: 'Vasai', dueDate: DUE, todayYmd: '2026-10-27' });
    assert.equal(o1.body, 'MSEB is overdue by 1 day — Vasai');
    assert.equal(o1.title, 'Bill overdue');
    assert.equal(reminderCopy({ slot: 'overdue:2026-10-29', name: 'MSEB', amount: 4200, outlet: 'Vasai', dueDate: DUE, todayYmd: '2026-10-29' }).body,
      'MSEB is overdue by 3 days — Vasai');
  });
});

describe('runBillReminders', () => {
  it('sends once at 09:00 three days before; a second sweep in the same slot sends nothing', async () => {
    const r1 = await runBillReminders(ist('2026-10-23', '09:05'));
    const r2 = await runBillReminders(ist('2026-10-23', '09:20'));
    assert.equal(r1.sent, 1);
    assert.equal(r2.sent, 0);
    const notes = await Notification.find({ restaurantId: rid }).lean();
    assert.equal(notes.length, 1);
    assert.equal(notes[0].type, 'bill_due');
    assert.equal(notes[0].body, 'MSEB due in 3 days — ₹4,200, Vasai');
    assert.equal(notes[0].refType, 'bill');
    assert.equal(notes[0].deepLink, '/bills?period=2026-10');
    assert.equal(notes[0].severity, 'warning');
    assert.equal(await BillReminderLog.countDocuments({}), 1);
  });

  it('before 09:00 outlet-local nothing is sent', async () => {
    const r = await runBillReminders(ist('2026-10-23', '08:59'));
    assert.equal(r.sent, 0);
    assert.equal(await Notification.countDocuments({}), 0);
  });

  it('next overdue day -> new notification, previous one resolved', async () => {
    await runBillReminders(ist('2026-10-27', '09:00'));
    await runBillReminders(ist('2026-10-28', '09:00'));
    const notes = await Notification.find({ restaurantId: rid }).sort({ createdAt: 1 }).lean();
    assert.equal(notes.length, 2);
    assert.equal(notes[0].type, 'bill_overdue');
    assert.equal(notes[0].status, 'resolved');
    assert.notEqual(notes[1].status, 'resolved');
    assert.equal(notes[1].body, 'MSEB is overdue by 2 days — Vasai');
    assert.equal(notes[1].severity, 'high');
  });

  it('due day resolves the earlier before_3d notification', async () => {
    await runBillReminders(ist('2026-10-23', '09:00'));
    await runBillReminders(ist('2026-10-26', '09:00'));
    const notes = await Notification.find({ restaurantId: rid }).sort({ createdAt: 1 }).lean();
    assert.equal(notes.length, 2);
    assert.equal(notes[0].status, 'resolved');
    assert.equal(notes[1].body, 'MSEB is due today — ₹4,200, Vasai');
  });

  it('an archived bill never nags, even with an occurrence left open', async () => {
    await runBillReminders(ist('2026-10-01', '09:00')); // creates the occurrences, nothing due
    await UtilityBill.updateOne({ _id: bill._id }, { $set: { archived: true } }); // open rows left behind
    const r = await runBillReminders(ist('2026-10-27', '09:00'));
    assert.equal(r.sent, 0);
    assert.equal(await Notification.countDocuments({}), 0);
    assert.equal(await BillReminderLog.countDocuments({}), 0);
  });

  it('paid occurrence -> nothing', async () => {
    await runBillReminders(ist('2026-10-01', '09:00')); // creates the occurrences, nothing due
    await BillOccurrence.updateMany({ restaurantId: rid }, { $set: { status: 'paid' } });
    const r = await runBillReminders(ist('2026-10-23', '09:00'));
    assert.equal(r.sent, 0);
    assert.equal(await Notification.countDocuments({}), 0);
  });

  it('flag-off restaurant -> nothing', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'flags.utilityBills': false } });
    const r = await runBillReminders(ist('2026-10-23', '09:00'));
    assert.equal(r.sent, 0);
    assert.equal(await Notification.countDocuments({}), 0);
    assert.equal(await BillOccurrence.countDocuments({}), 0);
  });

  it('uses the outlet timezone for 09:00', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.timezone': 'Asia/Dubai' } }); // IST - 1:30
    const early = await runBillReminders(ist('2026-10-23', '10:00')); // 08:30 Dubai
    assert.equal(early.sent, 0);
    const later = await runBillReminders(ist('2026-10-23', '10:30')); // 09:00 Dubai
    assert.equal(later.sent, 1);
  });

  it('chain: member without bills gets nothing, with bills gets one push, owner gets one', async () => {
    const group = await RestaurantGroup.create({
      name: 'G', owner: { name: 'O', email: 'g@x.com', phone: '9000000000', passwordHash: 'x' },
      branches: [{ restaurantId: rid, access: 'full' }],
    });
    const none = await GroupMember.create({ groupId: group._id, name: 'CMO', email: 'a@x.com', passwordHash: 'h', permissions: ['marketing'] });
    const viewer = await GroupMember.create({ groupId: group._id, name: 'CFO', email: 'b@x.com', passwordHash: 'h', permissions: ['bills:view'] });
    const owner = await GroupMember.create({ groupId: group._id, name: 'Own', email: 'c@x.com', passwordHash: 'h', isOwner: true });
    await GroupMember.create({ groupId: group._id, name: 'Gone', email: 'd@x.com', passwordHash: 'h', permissions: ['bills'], isActive: false });
    // A member of an unrelated group never hears about this outlet.
    const other = await RestaurantGroup.create({ name: 'H', owner: { name: 'O', email: 'h@x.com', phone: '9000000001', passwordHash: 'x' } });
    await GroupMember.create({ groupId: other._id, name: 'X', email: 'e@x.com', passwordHash: 'h', permissions: ['bills'] });

    await runBillReminders(ist('2026-10-23', '09:00'));
    await runBillReminders(ist('2026-10-23', '09:15'));

    const ids = memberPushes.map((p) => p.memberId).sort();
    assert.deepEqual(ids, [String(viewer._id), String(owner._id)].sort());
    assert.ok(!ids.includes(String(none._id)));
    assert.equal(memberPushes[0].url, '/group/bills');
    assert.equal(memberPushes[0].title, 'Bill reminder');
    assert.equal(memberPushes[0].body, 'MSEB due in 3 days — ₹4,200, Vasai');
  });

  it('a send that throws keeps the log row (no retry) and does not stop other outlets', async () => {
    const group = await RestaurantGroup.create({
      name: 'G', owner: { name: 'O', email: 'g@x.com', phone: '9000000000', passwordHash: 'x' },
      branches: [{ restaurantId: rid, access: 'full' }],
    });
    await GroupMember.create({ groupId: group._id, name: 'CFO', email: 'b@x.com', passwordHash: 'h', permissions: ['bills'] });
    let calls = 0;
    __setBillReminderDeps({ sendPushToGroupMember: async () => { calls += 1; throw new Error('boom'); } });
    await runBillReminders(ist('2026-10-23', '09:00'));
    await runBillReminders(ist('2026-10-23', '09:15'));
    assert.equal(calls, 1);
    assert.equal(await BillReminderLog.countDocuments({ recipientKey: /^member:/ }), 1);
  });
});
