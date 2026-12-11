/**
 * createExpenseRecord — the shared expense-creation path used by the Expenses
 * controller and (later) server callers such as utility-bill mark-paid.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, Expense, ExpenseCategory, createExpenseRecord;

describe('createExpenseRecord', () => {
  let rest, cat;
  before(async () => {
    mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Expense = (await import('../models/Expense.js')).default;
    ExpenseCategory = (await import('../models/ExpenseCategory.js')).default;
    ({ createExpenseRecord } = await import('./expenseCreate.service.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant, Expense, ExpenseCategory].map((M) => M.deleteMany({})));
    rest = await Restaurant.create({ name: 'R', owner: { name: 'O', email: `o${Date.now()}@t.com`, phone: '9', passwordHash: 'h' } });
    cat = await ExpenseCategory.create({ restaurantId: rest._id, name: 'Utilities', kind: 'expense' });
  });

  const actor = (role, name = role) => ({ id: String(new mongoose.Types.ObjectId()), name, role });
  const body = (extra = {}) => ({ type: 'expense', amount: 500, paymentMode: 'upi', category: String(cat._id), ...extra });

  it('owner actor → approved', async () => {
    const e = await createExpenseRecord({ restaurantId: String(rest._id), actor: actor('owner'), body: body({ amount: 9000 }) });
    assert.equal(e.approval.status, 'approved');
    assert.equal(e.recordedBy.role, 'owner');
  });

  it('manager actor at 2500 → pending (default threshold 2000)', async () => {
    const e = await createExpenseRecord({ restaurantId: String(rest._id), actor: actor('manager'), body: body({ amount: 2500 }) });
    assert.equal(e.approval.status, 'pending');
  });

  it('manager actor at 1500 → approved', async () => {
    const e = await createExpenseRecord({ restaurantId: String(rest._id), actor: actor('manager'), body: body({ amount: 1500 }) });
    assert.equal(e.approval.status, 'approved');
  });

  it("approvalOverride 'approved' with role 'chain' at 9000 → approved, recordedBy.role 'chain'", async () => {
    const a = actor('chain', 'Head Office Hari');
    const e = await createExpenseRecord({ restaurantId: String(rest._id), actor: a, body: body({ amount: 9000 }), approvalOverride: 'approved' });
    assert.equal(e.approval.status, 'approved');
    assert.equal(String(e.approval.by), a.id);
    assert.equal(e.approval.byName, 'Head Office Hari');
    assert.ok(e.approval.at instanceof Date);
    assert.equal(e.recordedBy.role, 'chain');
    assert.equal(e.recordedBy.name, 'Head Office Hari');
  });

  it('invalid paymentMode rejects with status 400', async () => {
    await assert.rejects(
      createExpenseRecord({ restaurantId: String(rest._id), actor: actor('owner'), body: body({ paymentMode: 'barter' }) }),
      (err) => err.status === 400 && err.message === 'Invalid paymentMode',
    );
    assert.equal(await Expense.countDocuments({}), 0);
  });

  it('persists billOccurrenceId passed by a server caller', async () => {
    const occ = new mongoose.Types.ObjectId();
    const e = await createExpenseRecord({ restaurantId: String(rest._id), actor: actor('owner'), body: body({ billOccurrenceId: String(occ) }) });
    const stored = await Expense.findById(e._id).lean();
    assert.equal(String(stored.billOccurrenceId), String(occ));
  });

  it('the controller strips billOccurrenceId from the request body', async () => {
    const ctrl = await import('../controllers/expenses.controller.js');
    const occ = new mongoose.Types.ObjectId();
    const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(d) { this.body = d; return this; } };
    const req = { params: { restaurantId: String(rest._id) }, body: body({ billOccurrenceId: String(occ) }), user: { id: String(new mongoose.Types.ObjectId()), role: 'owner', name: 'O', restaurantId: String(rest._id) } };
    await ctrl.createExpense(req, res, (e) => { throw e; });
    assert.equal(res.statusCode, 201);
    const stored = await Expense.findById(res.body._id).lean();
    assert.equal(stored.billOccurrenceId, null);
  });
});
