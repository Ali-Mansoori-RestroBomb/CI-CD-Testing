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

  it("refuses another outlet's supplier on a credit purchase", async () => {
    const foreign = await Supplier.create({ restaurantId: new mongoose.Types.ObjectId(), name: 'Elsewhere' });
    const r = res(); await ctrl.createExpense(req(credit({ supplierId: String(foreign._id) })), r, next);
    assert.equal(r.statusCode, 400);
    assert.equal(await Expense.countDocuments({}), 0);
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
  const asUser = (r, id) => ({ ...r, user: { ...r.user, id } });

  it('a manager may not approve or reject a credit entry they recorded themselves; the owner may', async () => {
    const me = String(new mongoose.Types.ObjectId());
    const c = res(); await ctrl.createExpense(asUser(req(credit()), me), c, next);
    assert.equal(c.body.approval.status, 'pending');
    const params = { restaurantId: String(rest._id), id: String(c.body._id) };
    const a = res(); await ctrl.approveExpense({ ...asUser(req({}), me), params }, a, next);
    assert.equal(a.statusCode, 403);
    assert.match(a.body.error, /own entry/);
    const j = res(); await ctrl.rejectExpense({ ...asUser(req({}), me), params }, j, next);
    assert.equal(j.statusCode, 403);
    const other = res(); await ctrl.approveExpense({ ...req({}), params }, other, next); // a different manager
    assert.equal(other.statusCode, 200);
  });

  it('an owner approves their own entries as before', async () => {
    const me = String(new mongoose.Types.ObjectId());
    const e = await Expense.create({ restaurantId: rest._id, type: 'expense', amount: 5000, paymentMode: 'cash', approval: { status: 'pending' }, recordedBy: { userId: me } });
    const a = res(); await ctrl.approveExpense({ ...asUser(req({}, 'owner'), me), params: { restaurantId: String(rest._id), id: String(e._id) } }, a, next);
    assert.equal(a.statusCode, 200);
  });

  describe('editing a bill into credit', () => {
    const cashBill = (extra = {}) => Expense.create({ restaurantId: rest._id, type: 'expense', amount: 10, paymentMode: 'cash', category: cat._id, approval: { status: 'approved' }, ...extra });
    const edit = (id, body, role = 'manager') => { const r = res(); return ctrl.editExpense({ ...req(body, role), params: { restaurantId: String(rest._id), id: String(id) } }, r, next).then(() => r); };

    it('needs a supplier', async () => {
      const e = await cashBill();
      const r = await edit(e._id, { paymentMode: 'credit' });
      assert.equal(r.statusCode, 400);
      assert.match(r.body.error, /Pick the supplier for a credit purchase/);
      assert.equal((await Expense.findById(e._id).lean()).paymentMode, 'cash');
    });

    it('a supplier in the same edit is accepted; a manager edit goes back to pending', async () => {
      const e = await cashBill();
      const r = await edit(e._id, { paymentMode: 'credit', supplierId: String(sup._id) });
      assert.equal(r.statusCode, 200);
      const fresh = await Expense.findById(e._id).lean();
      assert.equal(String(fresh.supplierId), String(sup._id));
      assert.equal(fresh.approval.status, 'pending');
      assert.equal(fresh.credit.status, 'unpaid');
    });

    it('an existing supplier is enough; an owner edit stays approved', async () => {
      const e = await cashBill({ supplierId: sup._id });
      const r = await edit(e._id, { paymentMode: 'credit' }, 'owner');
      assert.equal(r.statusCode, 200);
      assert.equal((await Expense.findById(e._id).lean()).approval.status, 'approved');
    });

    it("refuses another outlet's supplier", async () => {
      const foreign = await Supplier.create({ restaurantId: new mongoose.Types.ObjectId(), name: 'X' });
      const e = await cashBill();
      const r = await edit(e._id, { paymentMode: 'credit', supplierId: String(foreign._id) });
      assert.equal(r.statusCode, 400);
    });

    it('flag off: switching to credit is unchanged (no supplier needed, approval untouched)', async () => {
      await Restaurant.updateOne({ _id: rest._id }, { $set: { 'flags.supplierCredit': false } });
      const e = await cashBill();
      const r = await edit(e._id, { paymentMode: 'credit' });
      assert.equal(r.statusCode, 200);
      assert.equal((await Expense.findById(e._id).lean()).approval.status, 'approved');
    });
  });
});
