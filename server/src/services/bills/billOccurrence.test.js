import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, UtilityBill, BillOccurrence, Expense, svc;
const rid = new mongoose.Types.ObjectId();
const cat = new mongoose.Types.ObjectId();
const actor = { id: new mongoose.Types.ObjectId(), name: 'Owner', role: 'owner' };

const mkBill = (o = {}) => UtilityBill.create({
  restaurantId: rid, name: 'Rent', kind: 'rent', cycle: 'monthly', dueDay: 5,
  usualAmount: 4200, expenseCategoryId: cat, startsOn: '2026-01-01', ...o,
});

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'billOccurrenceTest' });
  UtilityBill = (await import('../../models/UtilityBill.js')).default;
  BillOccurrence = (await import('../../models/BillOccurrence.js')).default;
  Expense = (await import('../../models/Expense.js')).default;
  svc = await import('./billOccurrence.service.js');
  await BillOccurrence.init();
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Promise.all([UtilityBill.deleteMany({}), BillOccurrence.deleteMany({}), Expense.deleteMany({})]);
});

describe('ensureOccurrences', () => {
  it('is idempotent: second run inserts 0, two rows for a monthly bill', async () => {
    await mkBill();
    assert.equal(await svc.ensureOccurrences(rid, '2026-10-23'), 2);
    assert.equal(await svc.ensureOccurrences(rid, '2026-10-23'), 0);
    const rows = await BillOccurrence.find({}).sort('periodKey').lean();
    assert.deepEqual(rows.map((r) => [r.periodKey, r.dueDate, r.amount]),
      [['2026-10', '2026-10-05', 4200], ['2026-11', '2026-11-05', 4200]]);
  });
  it('skips archived bills', async () => {
    await mkBill({ archived: true });
    assert.equal(await svc.ensureOccurrences(rid, '2026-10-23'), 0);
  });
  it('quarterly bill only gets its matching period', async () => {
    await mkBill({ cycle: 'quarterly', startMonth: 11 });
    assert.equal(await svc.ensureOccurrences(rid, '2026-10-23'), 1);
    const rows = await BillOccurrence.find({}).lean();
    assert.equal(rows[0].periodKey, '2026-11');
  });
  it('swallows duplicate-key races', async () => {
    await mkBill();
    const r = await Promise.all([svc.ensureOccurrences(rid, '2026-10-23'), svc.ensureOccurrences(rid, '2026-10-23')]);
    assert.equal(r[0] + r[1], 2);
    assert.equal(await BillOccurrence.countDocuments({}), 2);
  });
});

describe('ensureOccurrences — never before the bill existed', () => {
  it('created on the 23rd with due day 5: no current-month occurrence, next month exists', async () => {
    await mkBill({ startsOn: '2026-10-23' });
    assert.equal(await svc.ensureOccurrences(rid, '2026-10-23'), 1);
    const rows = await BillOccurrence.find({}).lean();
    assert.deepEqual(rows.map((r) => r.periodKey), ['2026-11']);
  });
  it('created on the 2nd with due day 5: current month exists', async () => {
    await mkBill({ startsOn: '2026-10-02' });
    assert.equal(await svc.ensureOccurrences(rid, '2026-10-23'), 2);
  });
  it('created on the due day itself: that month exists', async () => {
    await mkBill({ startsOn: '2026-10-05' });
    assert.equal(await svc.ensureOccurrences(rid, '2026-10-23'), 2);
  });
  it('a row with no startsOn falls back to createdAt in the outlet timezone', async () => {
    const b = await mkBill({ startsOn: undefined });
    // 2026-10-22T19:00Z is already the 23rd in IST.
    await UtilityBill.collection.updateOne({ _id: b._id }, { $unset: { startsOn: '' }, $set: { createdAt: new Date('2026-10-22T19:00:00Z') } });
    assert.equal(await svc.ensureOccurrences(rid, '2026-10-23'), 1);
    assert.deepEqual((await BillOccurrence.find({}).lean()).map((r) => r.periodKey), ['2026-11']);
  });
});

describe('applyTemplateChange', () => {
  it('updates unedited open occurrences only', async () => {
    const bill = await mkBill();
    await svc.ensureOccurrences(rid, '2026-10-23');
    await BillOccurrence.updateOne({ billId: bill._id, periodKey: '2026-11' }, { editedAmount: true, amount: 999 });
    await BillOccurrence.updateOne({ billId: bill._id, periodKey: '2026-10' }, { status: 'paid', paid: { amount: 4200 } });
    bill.usualAmount = 5000; bill.dueDay = 10;
    await svc.applyTemplateChange(bill);
    const oct = await BillOccurrence.findOne({ periodKey: '2026-10' }).lean();
    const nov = await BillOccurrence.findOne({ periodKey: '2026-11' }).lean();
    assert.equal(oct.amount, 4200); assert.equal(oct.dueDate, '2026-10-05');
    assert.equal(nov.amount, 999); assert.equal(nov.dueDate, '2026-11-10');
  });
  it('updates both fields on a plain open occurrence', async () => {
    const bill = await mkBill();
    await svc.ensureOccurrences(rid, '2026-10-23');
    bill.usualAmount = 5000; bill.dueDay = 10;
    await svc.applyTemplateChange(bill);
    const oct = await BillOccurrence.findOne({ periodKey: '2026-10' }).lean();
    assert.equal(oct.amount, 5000); assert.equal(oct.dueDate, '2026-10-10');
  });
});

describe('editOccurrence', () => {
  it('edits amount and date, sets flags, appends history', async () => {
    await mkBill(); await svc.ensureOccurrences(rid, '2026-10-23');
    const occ = await BillOccurrence.findOne({ periodKey: '2026-10' });
    const out = await svc.editOccurrence(occ._id, rid, { amount: 4500, dueDate: '2026-10-12' }, actor);
    assert.equal(out.amount, 4500); assert.equal(out.dueDate, '2026-10-12');
    assert.equal(out.editedAmount, true); assert.equal(out.editedDueDate, true);
    assert.equal(out.history.length, 1);
    assert.equal(out.history[0].action, 'edit'); assert.equal(out.history[0].byName, 'Owner');
  });
  it('rejects a date outside the period month with 400', async () => {
    await mkBill(); await svc.ensureOccurrences(rid, '2026-10-23');
    const occ = await BillOccurrence.findOne({ periodKey: '2026-10' });
    await assert.rejects(svc.editOccurrence(occ._id, rid, { dueDate: '2026-11-02' }, actor), { status: 400 });
  });
  it('rejects a paid occurrence with 409', async () => {
    await mkBill(); await svc.ensureOccurrences(rid, '2026-10-23');
    const occ = await BillOccurrence.findOne({ periodKey: '2026-10' });
    await BillOccurrence.updateOne({ _id: occ._id }, { status: 'paid' });
    await assert.rejects(svc.editOccurrence(occ._id, rid, { amount: 1 }, actor), { status: 409 });
  });
  it('404 for another restaurant', async () => {
    await mkBill(); await svc.ensureOccurrences(rid, '2026-10-23');
    const occ = await BillOccurrence.findOne({});
    await assert.rejects(svc.editOccurrence(occ._id, new mongoose.Types.ObjectId(), { amount: 1 }, actor), { status: 404 });
  });
});

describe('listCalendar', () => {
  it('shows live expense figures for paid rows', async () => {
    const bill = await mkBill({ paidTo: 'Landlord', accountRef: 'A1' });
    await svc.ensureOccurrences(rid, '2026-10-23');
    const exp = await Expense.create({
      restaurantId: rid, type: 'expense', amount: 4200, paymentMode: 'cash',
      approval: { status: 'pending' },
    });
    await BillOccurrence.updateOne({ billId: bill._id, periodKey: '2026-10' },
      { status: 'paid', paid: { amount: 4200, mode: 'cash', expenseId: exp._id } });
    await Expense.updateOne({ _id: exp._id }, { amount: 4300, paymentMode: 'upi' });
    const rows = await svc.listCalendar([rid], '2026-10', '2026-11', '2026-10-23');
    assert.equal(rows.length, 2);
    assert.equal(rows[0].periodKey, '2026-10');
    assert.equal(rows[0].state, 'paid');
    assert.equal(rows[0].paid.amount, 4300); assert.equal(rows[0].paid.mode, 'upi');
    assert.equal(rows[0].expenseApproval, 'pending');
    assert.equal(rows[0].billName, 'Rent'); assert.equal(rows[0].paidTo, 'Landlord');
    assert.equal(rows[1].state, 'upcoming');
  });
  it('still lists occurrences of archived bills', async () => {
    const bill = await mkBill(); await svc.ensureOccurrences(rid, '2026-10-23');
    await UtilityBill.updateOne({ _id: bill._id }, { archived: true });
    assert.equal((await svc.listCalendar([rid], '2026-10', '2026-11', '2026-10-23')).length, 2);
  });
});

describe('attentionList', () => {
  it('overdue first, then due_soon, excludes upcoming/paid', async () => {
    await mkBill({ name: 'A', dueDay: 25 });  // Oct 25: due_soon on 10-23
    await mkBill({ name: 'B', dueDay: 20 });  // Oct 20: overdue
    await mkBill({ name: 'C', dueDay: 1 });   // Nov 1 upcoming, Oct 1 overdue
    await svc.ensureOccurrences(rid, '2026-10-23');
    const rows = await svc.attentionList([rid], '2026-10-23');
    assert.deepEqual(rows.map((r) => [r.billName, r.state]),
      [['C', 'overdue'], ['B', 'overdue'], ['A', 'due_soon']]);
  });
});

describe('earlierOpenList', () => {
  it('open rows due before the period, oldest first; not paid, not archived bills, not this month', async () => {
    const live = await mkBill({ name: 'Rent' });
    const gone = await mkBill({ name: 'Old meter', archived: true });
    const mk = (billId, periodKey, o = {}) => BillOccurrence.create({
      restaurantId: rid, billId, periodKey, dueDate: `${periodKey}-05`, amount: 4200, ...o,
    });
    await mk(live._id, '2026-09');
    await mk(live._id, '2026-08');
    await mk(live._id, '2026-07', { status: 'paid' });
    await mk(live._id, '2026-10');
    await mk(gone._id, '2026-09');
    await BillOccurrence.create({ restaurantId: new mongoose.Types.ObjectId(), billId: live._id, periodKey: '2026-06', dueDate: '2026-06-05' });
    const rows = await svc.earlierOpenList([rid], '2026-10', '2026-10-23');
    assert.deepEqual(rows.map((r) => [r.periodKey, r.billName, r.state]),
      [['2026-08', 'Rent', 'overdue'], ['2026-09', 'Rent', 'overdue']]);
  });
});

describe('archived bills never nag', () => {
  it('attentionList leaves out an open occurrence of an archived bill', async () => {
    const bill = await mkBill({ dueDay: 20 });
    await svc.ensureOccurrences(rid, '2026-10-23');
    await UtilityBill.updateOne({ _id: bill._id }, { archived: true });
    assert.equal((await svc.attentionList([rid], '2026-10-23')).length, 0);
  });
});
