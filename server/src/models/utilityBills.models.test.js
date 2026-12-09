import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import UtilityBill from './UtilityBill.js';
import BillOccurrence from './BillOccurrence.js';
import BillReminderLog from './BillReminderLog.js';
import Restaurant from './Restaurant.js';
import Notification from './Notification.js';
import Expense from './Expense.js';

let mongod;
const oid = () => new mongoose.Types.ObjectId();
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([UtilityBill, BillOccurrence, BillReminderLog].map((m) => m.init()));
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

const base = () => ({ restaurantId: oid(), name: 'Rent', kind: 'rent', dueDay: 5, expenseCategoryId: oid() });

test('UtilityBill rejects unknown kind and out-of-range dueDay', async () => {
  await assert.rejects(UtilityBill.create({ ...base(), kind: 'tax' }));
  await assert.rejects(UtilityBill.create({ ...base(), dueDay: 0 }));
  await assert.rejects(UtilityBill.create({ ...base(), dueDay: 32 }));
  const ok = await UtilityBill.create(base());
  assert.equal(ok.cycle, 'monthly');
  assert.equal(ok.archived, false);
});

test('UtilityBill: startMonth required unless monthly; usualAmount > 0', async () => {
  await assert.rejects(UtilityBill.create({ ...base(), cycle: 'quarterly' }));
  await UtilityBill.create({ ...base(), cycle: 'quarterly', startMonth: 2 });
  await assert.rejects(UtilityBill.create({ ...base(), startMonth: 13 }));
  await assert.rejects(UtilityBill.create({ ...base(), usualAmount: 0 }));
});

test('BillOccurrence: duplicate (billId, periodKey) throws 11000', async () => {
  const d = { restaurantId: oid(), billId: oid(), periodKey: '2026-10', dueDate: '2026-10-05' };
  const o = await BillOccurrence.create(d);
  assert.equal(o.status, 'open');
  await assert.rejects(BillOccurrence.create(d), (e) => e.code === 11000);
});

test('BillReminderLog: duplicate throws 11000', async () => {
  const d = { occurrenceId: oid(), recipientKey: 'u1', slot: 'before_3d' };
  await BillReminderLog.create(d);
  await assert.rejects(BillReminderLog.create(d), (e) => e.code === 11000);
});

test('Restaurant.flags.utilityBills defaults false', () => {
  assert.equal(new Restaurant({}).flags.utilityBills, false);
});

test('Notification accepts bill_due / bill_overdue with refType bill', async () => {
  for (const type of ['bill_due', 'bill_overdue']) {
    const n = await Notification.create({ restaurantId: oid(), type, refType: 'bill', refId: oid(), title: 'x' });
    assert.equal(n.refType, 'bill');
  }
});

test('Expense.billOccurrenceId defaults null', () => {
  assert.equal(new Expense({}).billOccurrenceId, null);
});

test('Expense billOccurrenceId index covers only linked rows (partial on ObjectId, not sparse)', async () => {
  const spec = Expense.schema.indexes().find(([keys]) => Object.keys(keys).join() === 'billOccurrenceId');
  assert.ok(spec, 'index declared');
  assert.equal(spec[1].sparse, undefined);
  assert.deepEqual(spec[1].partialFilterExpression, { billOccurrenceId: { $type: 'objectId' } });
  await Expense.init();
  const built = (await Expense.collection.indexes()).find((i) => i.key?.billOccurrenceId === 1);
  assert.deepEqual(built.partialFilterExpression, { billOccurrenceId: { $type: 'objectId' } });
});
