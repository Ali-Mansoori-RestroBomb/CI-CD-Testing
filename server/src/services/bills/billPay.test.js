import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, UtilityBill, BillOccurrence, Expense, ExpenseCategory, Restaurant, Notification, Supplier, RestaurantGroup;
let svc, expensesCtl, groupFinanceCtl;
let rid, cat, bill, occ;
const ownerId = new mongoose.Types.ObjectId();
const owner = { id: String(ownerId), name: 'Owner O', role: 'owner' };
const manager = { id: String(new mongoose.Types.ObjectId()), name: 'Manager M', role: 'manager' };
const TODAY = '2026-10-23';

const baseInput = (o = {}) => ({ amount: 4200, paidOn: '2026-10-20', mode: 'upi', ...o });
const pay = (o = {}) => svc.markPaid({
  occId: occ._id, restaurantId: rid, actor: owner, via: 'outlet', canManage: false,
  input: baseInput(), todayYmd: TODAY, io: null, ...o,
});
function mockRes() {
  return { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(d) { this.body = d; return this; } };
}
const fail = (err) => { throw err; };

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'billPayTest' });
  UtilityBill = (await import('../../models/UtilityBill.js')).default;
  BillOccurrence = (await import('../../models/BillOccurrence.js')).default;
  Expense = (await import('../../models/Expense.js')).default;
  ExpenseCategory = (await import('../../models/ExpenseCategory.js')).default;
  Restaurant = (await import('../../models/Restaurant.js')).default;
  Notification = (await import('../../models/Notification.js')).default;
  Supplier = (await import('../../models/Supplier.js')).default;
  RestaurantGroup = (await import('../../models/RestaurantGroup.js')).default;
  svc = await import('./billPay.service.js');
  expensesCtl = await import('../../controllers/expenses.controller.js');
  groupFinanceCtl = await import('../../controllers/groupFinance.controller.js');
  await BillOccurrence.init();
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Promise.all([UtilityBill, BillOccurrence, Expense, ExpenseCategory, Restaurant, Notification, Supplier, RestaurantGroup]
    .map((M) => M.deleteMany({})));
  const r = await Restaurant.create({ name: 'Sip & Kush', owner: { name: 'o', email: 'o@x.com', phone: '1', passwordHash: 'h' } });
  rid = r._id;
  cat = await ExpenseCategory.create({ restaurantId: null, name: 'Utilities', kind: 'expense' });
  bill = await UtilityBill.create({
    restaurantId: rid, name: 'Electricity', kind: 'electricity', cycle: 'monthly', dueDay: 5,
    usualAmount: 4200, expenseCategoryId: cat._id, paidTo: 'MSEB',
  });
  occ = await BillOccurrence.create({ restaurantId: rid, billId: bill._id, periodKey: '2026-10', dueDate: '2026-10-05', amount: 4200 });
});

describe('markPaid', () => {
  it('concurrent markPaid creates one expense', async () => {
    const [a, b] = await Promise.allSettled([pay(), pay({ actor: manager })]);
    const ok = [a, b].filter((x) => x.status === 'fulfilled');
    const bad = [a, b].filter((x) => x.status === 'rejected');
    assert.equal(ok.length, 1);
    assert.equal(bad.length, 1);
    assert.equal(bad[0].reason.status, 409);
    assert.match(bad[0].reason.message, /^Already marked paid by (Owner O|Manager M)$/);
    assert.equal(await Expense.countDocuments({ billOccurrenceId: occ._id }), 1);
    const row = await BillOccurrence.findById(occ._id).lean();
    assert.equal(row.status, 'paid');
    assert.equal(String(row.paid.expenseId), String(ok[0].value.expense._id));
  });

  it('rolls back claim when expense creation throws', async () => {
    let claimedSeen = null;
    const boom = async ({ body }) => {
      claimedSeen = (await BillOccurrence.findById(body.billOccurrenceId).lean()).status;
      throw new Error('disk on fire');
    };
    await assert.rejects(svc.markPaid({
      occId: occ._id, restaurantId: rid, actor: owner, via: 'outlet', canManage: false,
      input: baseInput(), todayYmd: TODAY, io: null,
    }, { createExpense: boom }), /disk on fire/);
    assert.equal(claimedSeen, 'paid', 'the expense is created only after the claim');
    const row = await BillOccurrence.findById(occ._id).lean();
    assert.equal(row.status, 'open');
    assert.equal(row.paid, undefined);
    assert.equal(row.history, undefined, 'a rolled-back claim leaves no history');
    assert.equal(await Expense.countDocuments({}), 0);
    // and it can be paid again
    const { expense } = await pay();
    assert.ok(expense._id);
  });

  it('archived category → 400 before any claim', async () => {
    await ExpenseCategory.updateOne({ _id: cat._id }, { archived: true });
    await assert.rejects(pay(), (e) => e.status === 400 && /category no longer exists/.test(e.message));
    const row = await BillOccurrence.findById(occ._id).lean();
    assert.equal(row.status, 'open');
    assert.equal(row.paid, undefined);
  });

  it('missing / other-outlet category → 400', async () => {
    const other = await ExpenseCategory.create({ restaurantId: new mongoose.Types.ObjectId(), name: 'X', kind: 'expense' });
    await UtilityBill.updateOne({ _id: bill._id }, { expenseCategoryId: other._id });
    await assert.rejects(pay(), (e) => e.status === 400);
    await UtilityBill.updateOne({ _id: bill._id }, { expenseCategoryId: new mongoose.Types.ObjectId() });
    await assert.rejects(pay(), (e) => e.status === 400);
    assert.equal((await BillOccurrence.findById(occ._id).lean()).status, 'open');
  });

  it('outlet credit → 400; chain cash → 400; future paidOn → 400; bad amount → 400', async () => {
    await assert.rejects(pay({ input: baseInput({ mode: 'credit' }) }), (e) => e.status === 400);
    await assert.rejects(pay({ via: 'chain', input: baseInput({ mode: 'cash' }) }), (e) => e.status === 400);
    await assert.rejects(pay({ input: baseInput({ paidOn: '2026-10-24' }) }), (e) => e.status === 400);
    await assert.rejects(pay({ input: baseInput({ paidOn: '2026-02-30' }) }), (e) => e.status === 400);
    await assert.rejects(pay({ input: baseInput({ amount: 0 }) }), (e) => e.status === 400);
    await assert.rejects(pay({ input: baseInput({ amount: 10_000_001 }) }), (e) => e.status === 400);
    assert.equal((await BillOccurrence.findById(occ._id).lean()).status, 'open');
    assert.equal(await Expense.countDocuments({}), 0);
  });

  it('builds the expense: category, paidTo, 12:00 IST, note, link', async () => {
    const { expense, occurrence } = await pay({ input: baseInput({ note: 'paid at counter' }) });
    assert.equal(expense.type, 'expense');
    assert.equal(String(expense.category), String(cat._id));
    assert.equal(expense.paidTo, 'MSEB');
    assert.equal(new Date(expense.occurredAt).toISOString(), '2026-10-20T06:30:00.000Z');
    assert.equal(expense.notes, 'Electricity — Oct 2026 (bill reminder) — paid at counter');
    assert.equal(String(expense.billOccurrenceId), String(occ._id));
    assert.equal(occurrence.status, 'paid');
    assert.equal(occurrence.paid.byName, 'Owner O');
    assert.equal(occurrence.paid.via, 'outlet');
    assert.equal(occurrence.paid.amount, 4200);
    assert.equal(occurrence.history.at(-1).action, 'paid');
  });

  it('cash paid today at 20:00 falls inside the evening shift that opened at 18:00', async () => {
    const { buildCloseReportFields } = await import('../drawerClose.service.js');
    const shiftStart = new Date('2026-10-23T12:30:00Z'); // 18:00 IST
    const payAt = new Date('2026-10-23T14:30:00Z'); // 20:00 IST
    const { expense } = await svc.markPaid({
      occId: occ._id, restaurantId: rid, actor: owner, via: 'outlet', canManage: false,
      input: baseInput({ paidOn: TODAY, mode: 'cash', cashSource: 'drawer' }), todayYmd: TODAY, io: null,
    }, { now: () => payAt });
    assert.equal(new Date(expense.occurredAt).toISOString(), payAt.toISOString());
    const close = await buildCloseReportFields(rid, {
      shiftStart, shiftEnd: new Date('2026-10-23T16:00:00Z'), openingFloat: 0,
    });
    assert.equal(close.paymentSummary.cash.expenses, 4200);
  });

  it('a back-dated payment is noon in the OUTLET timezone, not IST', async () => {
    const { expense } = await pay({ timeZone: 'Asia/Dubai' });
    assert.equal(new Date(expense.occurredAt).toISOString(), '2026-10-20T08:00:00.000Z');
  });

  it('manager amount 4200 → expense pending, occurrence paid', async () => {
    const { expense, occurrence } = await pay({ actor: manager });
    assert.equal(expense.approval.status, 'pending');
    assert.equal(occurrence.status, 'paid');
  });

  it('chain + canManage 9000 → approved, role chain; chain without manage → pending', async () => {
    const member = { id: String(new mongoose.Types.ObjectId()), name: 'Asha', role: 'group_member' };
    const r1 = await pay({ actor: member, via: 'chain', canManage: true, input: baseInput({ amount: 9000, mode: 'bank' }) });
    assert.equal(r1.expense.approval.status, 'approved');
    assert.equal(r1.expense.recordedBy.role, 'chain');
    assert.equal(r1.occurrence.paid.via, 'chain');

    const occ2 = await BillOccurrence.create({ restaurantId: rid, billId: bill._id, periodKey: '2026-11', dueDate: '2026-11-05', amount: 9000 });
    const r2 = await pay({ occId: occ2._id, actor: member, via: 'chain', canManage: false, input: baseInput({ amount: 9000, mode: 'bank' }) });
    assert.equal(r2.expense.approval.status, 'pending');
    assert.equal(r2.expense.recordedBy.role, 'chain');
  });

  it('cash drawer payment → paymentMode cash, cashSource drawer', async () => {
    const { expense, occurrence } = await pay({ input: baseInput({ mode: 'cash', cashSource: 'drawer' }) });
    assert.equal(expense.paymentMode, 'cash');
    assert.equal(expense.cashSource, 'drawer');
    assert.equal(occurrence.paid.cashSource, 'drawer');
  });

  it('open bill_due / bill_overdue notifications are resolved after markPaid', async () => {
    await Notification.create({ restaurantId: rid, type: 'bill_due', title: 'Electricity due', refType: 'bill', refId: occ._id });
    await Notification.create({ restaurantId: rid, type: 'bill_overdue', title: 'Electricity overdue', refType: 'bill', refId: occ._id });
    await pay();
    const rows = await Notification.find({ refId: occ._id }).lean();
    assert.equal(rows.length, 2);
    assert.ok(rows.every((n) => n.status === 'resolved'));
  });

  it('a skipped occurrence refuses payment with 409', async () => {
    await svc.skipOccurrence({ occId: occ._id, restaurantId: rid, actor: owner });
    await assert.rejects(pay(), (e) => e.status === 409 && e.message === 'This bill was skipped');
  });
});

describe('markUnpaid / skip', () => {
  it('markUnpaid voids the expense and reopens the occurrence', async () => {
    const { expense } = await pay();
    const row = await svc.markUnpaid({ occId: occ._id, restaurantId: rid, actor: owner });
    assert.equal(row.status, 'open');
    assert.equal(row.paid, undefined);
    assert.equal(row.history.at(-1).action, 'unpaid');
    const e = await Expense.findById(expense._id).lean();
    assert.equal(e.voided.isVoided, true);
    assert.equal(e.voided.reason, 'Bill marked unpaid');
  });

  it('markUnpaid on an open occurrence → 409', async () => {
    await assert.rejects(svc.markUnpaid({ occId: occ._id, restaurantId: rid, actor: owner }), (e) => e.status === 409);
  });

  it('skipOccurrence: open → skipped, resolves notifications, second skip 409', async () => {
    await Notification.create({ restaurantId: rid, type: 'bill_due', title: 'due', refType: 'bill', refId: occ._id });
    const row = await svc.skipOccurrence({ occId: occ._id, restaurantId: rid, actor: owner });
    assert.equal(row.status, 'skipped');
    assert.equal(row.skipped.byName, 'Owner O');
    assert.equal(row.history.at(-1).action, 'skipped');
    assert.equal((await Notification.findOne({ refId: occ._id }).lean()).status, 'resolved');
    await assert.rejects(svc.skipOccurrence({ occId: occ._id, restaurantId: rid, actor: owner }), (e) => e.status === 409);
  });
});

describe('reopen hook', () => {
  const ownerReq = (id, body = {}) => ({
    params: { restaurantId: String(rid), id: String(id) }, body,
    user: { id: owner.id, role: 'owner', name: 'Owner O', restaurantId: String(rid) },
  });

  it('void reopens occurrence', async () => {
    const { expense } = await pay();
    const res = mockRes();
    await expensesCtl.voidExpense(ownerReq(expense._id, { reason: 'wrong' }), res, fail);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(res.body.voided.isVoided, true);
    const row = await BillOccurrence.findById(occ._id).lean();
    assert.equal(row.status, 'open');
    assert.equal(row.paid, undefined);
    assert.equal(row.history.at(-1).action, 'reopened');
    assert.equal(row.history.at(-1).byName, 'system');
  });

  it('outlet reject reopens occurrence', async () => {
    const { expense } = await pay({ actor: manager });
    const res = mockRes();
    await expensesCtl.rejectExpense(ownerReq(expense._id), res, fail);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal((await BillOccurrence.findById(occ._id).lean()).status, 'open');
  });

  it('chain reject reopens occurrence', async () => {
    const group = await RestaurantGroup.create({
      name: 'Chain', owner: { name: 'G', email: 'g@x.com', phone: '1', passwordHash: 'h' },
      branches: [{ restaurantId: rid, access: 'full' }],
    });
    const { expense } = await pay({ actor: manager });
    const res = mockRes();
    await groupFinanceCtl.actGroupApproval({
      user: { id: String(group._id), role: 'group_owner', groupId: String(group._id) },
      params: { rid: String(rid), expenseId: String(expense._id) },
      body: { action: 'reject' },
    }, res, fail);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal((await BillOccurrence.findById(occ._id).lean()).status, 'open');
  });

  it('editing the expense back to pending leaves occurrence paid', async () => {
    await Restaurant.updateOne({ _id: rid }, { 'flags.supplierCredit': true });
    const sup = await Supplier.create({ restaurantId: rid, name: 'MSEB' });
    const { expense } = await pay();
    assert.equal(expense.approval.status, 'approved');
    const res = mockRes();
    await expensesCtl.editExpense({
      params: { restaurantId: String(rid), id: String(expense._id) },
      body: { paymentMode: 'credit', supplierId: String(sup._id) },
      user: { id: manager.id, role: 'manager', name: 'Manager M', restaurantId: String(rid) },
    }, res, fail);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(res.body.approval.status, 'pending');
    assert.equal((await BillOccurrence.findById(occ._id).lean()).status, 'paid');
  });

  it('reopenForExpense never throws and ignores unlinked expenses', async () => {
    await svc.reopenForExpense('not-an-id');
    await svc.reopenForExpense(new mongoose.Types.ObjectId());
    const { expense } = await pay();
    await Expense.updateOne({ _id: expense._id }, { 'voided.isVoided': true });
    await svc.reopenForExpense(expense._id);
    assert.equal((await BillOccurrence.findById(occ._id).lean()).status, 'open');
  });
});

describe('orphaned link (Expense made, link write lost)', () => {
  // The orphan: the claim and the Expense both landed, the paid.expenseId write did not.
  const orphan = async (o = {}) => {
    const r = await pay(o);
    await BillOccurrence.updateOne({ _id: occ._id }, { $set: { 'paid.expenseId': null } });
    return r.expense;
  };

  it('markUnpaid falls back to the expense that names this occurrence', async () => {
    const expense = await orphan();
    const row = await svc.markUnpaid({ occId: occ._id, restaurantId: rid, actor: owner });
    assert.equal(row.status, 'open');
    assert.equal((await Expense.findById(expense._id).lean()).voided.isVoided, true);
  });

  it('voiding the expense from the Expenses page reopens the occurrence', async () => {
    const expense = await orphan();
    const res = mockRes();
    await expensesCtl.voidExpense({
      params: { restaurantId: String(rid), id: String(expense._id) }, body: { reason: 'wrong' },
      user: { id: owner.id, role: 'owner', name: 'Owner O', restaurantId: String(rid) },
    }, res, fail);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const row = await BillOccurrence.findById(occ._id).lean();
    assert.equal(row.status, 'open');
    assert.equal(row.history.at(-1).action, 'reopened');
  });

  it('markPaid: Expense created, then a later step throws → the claim is kept and linked, not rolled back', async () => {
    const { createExpenseRecord } = await import('../expenseCreate.service.js');
    const lostReply = async (args) => { await createExpenseRecord(args); throw new Error('lost reply'); };
    const { occurrence, expense } = await svc.markPaid({
      occId: occ._id, restaurantId: rid, actor: owner, via: 'outlet', canManage: false,
      input: baseInput(), todayYmd: TODAY, io: null,
    }, { createExpense: lostReply });
    assert.equal(await Expense.countDocuments({ billOccurrenceId: occ._id }), 1);
    assert.equal(occurrence.status, 'paid');
    assert.equal(String(occurrence.paid.expenseId), String(expense._id));
  });

  it("an earlier payment's rejected expense is not mistaken for this one", async () => {
    // Paid by a manager, rejected by the owner: the bill reopens, the rejected row stays.
    const { expense: old } = await pay({ actor: manager });
    const res = mockRes();
    await expensesCtl.rejectExpense({
      params: { restaurantId: String(rid), id: String(old._id) }, body: {},
      user: { id: owner.id, role: 'owner', name: 'Owner O', restaurantId: String(rid) },
    }, res, fail);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal((await BillOccurrence.findById(occ._id).lean()).status, 'open');

    // A new attempt fails before any Expense exists → rolled back as before.
    const boom = async () => { throw new Error('disk on fire'); };
    await assert.rejects(svc.markPaid({
      occId: occ._id, restaurantId: rid, actor: owner, via: 'outlet', canManage: false,
      input: baseInput(), todayYmd: TODAY, io: null,
    }, { createExpense: boom }), /disk on fire/);
    assert.equal((await BillOccurrence.findById(occ._id).lean()).status, 'open');
  });

  it('voiding an OLD expense never reopens a payment still being recorded', async () => {
    const { expense: old } = await pay();
    await svc.markUnpaid({ occId: occ._id, restaurantId: rid, actor: owner }); // old is voided, bill open
    // A new claim in flight: paid, expense not created yet.
    await BillOccurrence.updateOne({ _id: occ._id }, {
      $set: { status: 'paid', paid: { at: new Date(Date.now() + 1000), byName: 'Owner O', amount: 4200, mode: 'upi', expenseId: null, via: 'outlet' } },
    });
    await svc.reopenForExpense(old._id);
    assert.equal((await BillOccurrence.findById(occ._id).lean()).status, 'paid');
    await assert.rejects(svc.markUnpaid({ occId: occ._id, restaurantId: rid, actor: owner }), (e) => e.status === 409);
  });
});
