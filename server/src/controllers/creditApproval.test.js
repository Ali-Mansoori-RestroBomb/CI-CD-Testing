import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, Expense, ExpenseCategory, Supplier, ctrl;
const res = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(d) { this.body = d; return this; } });
const next = (e) => { throw e; };

describe('credit approval', () => {
  let rest, cat, sup;
  before(async () => {
    mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Expense = (await import('../models/Expense.js')).default;
    ExpenseCategory = (await import('../models/ExpenseCategory.js')).default;
    Supplier = (await import('../models/Supplier.js')).default;
    ctrl = await import('./expenses.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant, Expense, ExpenseCategory, Supplier].map((M) => M.deleteMany({})));
    rest = await Restaurant.create({ name: 'R', owner: { name: 'O', email: `o${Date.now()}@t.com`, phone: '9', passwordHash: 'h' }, flags: { supplierCredit: true } });
    cat = await ExpenseCategory.create({ restaurantId: rest._id, name: 'Dairy', kind: 'expense' });
    sup = await Supplier.create({ restaurantId: rest._id, name: 'Vasundhra' });
  });
  const req = (body, role = 'manager') => ({ params: { restaurantId: String(rest._id) }, body, user: { id: String(new mongoose.Types.ObjectId()), role, name: role, restaurantId: String(rest._id) } });
  const credit = (extra = {}) => ({ type: 'expense', amount: 10, paymentMode: 'credit', category: String(cat._id), supplierId: String(sup._id), ...extra });

  it('a manager credit entry of ₹10 is pending and starts unpaid', async () => {
    const r = res(); await ctrl.createExpense(req(credit()), r, next);
    assert.equal(r.statusCode, 201);
    assert.equal(r.body.approval.status, 'pending');
    assert.deepEqual({ ...r.body.credit }, { paidAmount: 0, status: 'unpaid' });
  });

  it('an owner credit entry is approved at once', async () => {
    const r = res(); await ctrl.createExpense(req(credit(), 'owner'), r, next);
    assert.equal(r.body.approval.status, 'approved');
  });

  it('credit without a supplier is refused when the flag is on', async () => {
    const r = res(); await ctrl.createExpense(req(credit({ supplierId: undefined })), r, next);
    assert.equal(r.statusCode, 400);
    assert.match(r.body.error, /supplier/i);
  });

  it('flag off: credit follows the old threshold rule and needs no supplier', async () => {
    await Restaurant.updateOne({ _id: rest._id }, { $set: { 'flags.supplierCredit': false } });
    const r = res(); await ctrl.createExpense(req(credit({ supplierId: undefined })), r, next);
    assert.equal(r.statusCode, 201);
    assert.equal(r.body.approval.status, 'approved'); // 10 < 2000
    assert.equal(r.body.credit, undefined);
  });

  it('a non-credit cash expense keeps the threshold rule', async () => {
    const r = res(); await ctrl.createExpense(req({ type: 'expense', amount: 10, paymentMode: 'cash', category: String(cat._id) }), r, next);
    assert.equal(r.body.approval.status, 'approved');
  });

  it('a manager can approve a credit bill but not a non-credit one', async () => {
    const c = await Expense.create({ restaurantId: rest._id, type: 'expense', amount: 10, paymentMode: 'credit', approval: { status: 'pending' } });
    const n = await Expense.create({ restaurantId: rest._id, type: 'expense', amount: 5000, paymentMode: 'cash', approval: { status: 'pending' } });
    const a = res(); await ctrl.approveExpense({ ...req({}), params: { restaurantId: String(rest._id), id: String(c._id) } }, a, next);
    assert.equal(a.statusCode, 200);
    const b = res(); await ctrl.approveExpense({ ...req({}), params: { restaurantId: String(rest._id), id: String(n._id) } }, b, next);
    assert.equal(b.statusCode, 403);
  });
  it('flag off: a manager may not approve, reject or list credit entries (owner-only, as before)', async () => {
    await Restaurant.updateOne({ _id: rest._id }, { $set: { 'flags.supplierCredit': false } });
    const c = await Expense.create({ restaurantId: rest._id, type: 'expense', amount: 10, paymentMode: 'credit', approval: { status: 'pending' } });
    const a = res(); await ctrl.approveExpense({ ...req({}), params: { restaurantId: String(rest._id), id: String(c._id) } }, a, next);
    assert.equal(a.statusCode, 403);
    const j = res(); await ctrl.rejectExpense({ ...req({}), params: { restaurantId: String(rest._id), id: String(c._id) } }, j, next);
    assert.equal(j.statusCode, 403);
    const l = res(); await ctrl.listPending(req({}), l, next);
    assert.equal(l.statusCode, 403);
    assert.equal((await Expense.findById(c._id).lean()).approval.status, 'pending');
    // The owner is unaffected.
    const o = res(); await ctrl.listPending(req({}, 'owner'), o, next);
    assert.equal(o.statusCode, 200);
    assert.equal(o.body.expenses.length, 1);
  });

  it('flag on: a manager lists only credit entries', async () => {
    await Expense.create({ restaurantId: rest._id, type: 'expense', amount: 10, paymentMode: 'credit', approval: { status: 'pending' } });
    await Expense.create({ restaurantId: rest._id, type: 'expense', amount: 5000, paymentMode: 'cash', approval: { status: 'pending' } });
    const l = res(); await ctrl.listPending(req({}), l, next);
    assert.equal(l.statusCode, 200);
    assert.deepEqual(l.body.expenses.map((e) => e.paymentMode), ['credit']);
  });
});
