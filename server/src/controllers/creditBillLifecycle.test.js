import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, Expense, SupplierPayment, ctrl, svc;
const res = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(d) { this.body = d; return this; } });
const next = (e) => { throw e; };

describe('credit bill lifecycle', () => {
  let rest; const S = new mongoose.Types.ObjectId();
  before(async () => {
    mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Expense = (await import('../models/Expense.js')).default;
    SupplierPayment = (await import('../models/SupplierPayment.js')).default;
    ctrl = await import('./expenses.controller.js');
    svc = await import('../services/supplierCredit/supplierCredit.service.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant, Expense, SupplierPayment].map((M) => M.deleteMany({})));
    rest = await Restaurant.create({ name: 'R', owner: { name: 'O', email: `o${Date.now()}@t.com`, phone: '9', passwordHash: 'h' }, flags: { supplierCredit: true } });
  });
  const owner = (params, body = {}) => ({ params: { restaurantId: String(rest._id), ...params }, body, user: { id: String(new mongoose.Types.ObjectId()), role: 'owner', name: 'O', restaurantId: String(rest._id) } });
  const paidBill = async (amount = 500, pay = 500) => {
    const b = await Expense.create({ restaurantId: rest._id, supplierId: S, type: 'expense', paymentMode: 'credit', amount, credit: { paidAmount: 0, status: 'unpaid' } });
    const p = await svc.createPayment({ scope: { restaurantId: String(rest._id) }, supplierId: String(S), amount: pay, mode: 'upi', paidAt: new Date(), recordedBy: {} });
    return { b, p };
  };

  it('voiding a paid credit bill turns its payment into advance', async () => {
    const { b, p } = await paidBill();
    const r = res(); await ctrl.voidExpense(owner({ id: String(b._id) }, { reason: 'dup' }), r, next);
    assert.equal(r.statusCode, 200);
    assert.equal((await SupplierPayment.findById(p._id).lean()).unallocated, 500);
  });

  it('editing the amount below what was paid releases the excess', async () => {
    const { b, p } = await paidBill();
    const r = res(); await ctrl.editExpense(owner({ id: String(b._id) }, { amount: 300 }), r, next);
    assert.equal(r.statusCode, 200);
    assert.equal((await SupplierPayment.findById(p._id).lean()).unallocated, 200);
    assert.equal((await Expense.findById(b._id).lean()).credit.status, 'paid');
  });

  it('editing the amount up makes a paid bill part paid', async () => {
    const { b } = await paidBill();
    const r = res(); await ctrl.editExpense(owner({ id: String(b._id) }, { amount: 800 }), r, next);
    assert.equal((await Expense.findById(b._id).lean()).credit.status, 'part_paid');
  });

  it('changing a paid credit bill to cash releases its payments and drops credit', async () => {
    const { b, p } = await paidBill();
    const r = res(); await ctrl.editExpense(owner({ id: String(b._id) }, { paymentMode: 'cash' }), r, next);
    assert.equal(r.statusCode, 200);
    assert.equal((await SupplierPayment.findById(p._id).lean()).unallocated, 500);
    assert.equal((await Expense.findById(b._id).lean()).credit, undefined);
  });

  it('changing a cash bill to credit starts it unpaid', async () => {
    const b = await Expense.create({ restaurantId: rest._id, supplierId: S, type: 'expense', paymentMode: 'cash', amount: 90 });
    const r = res(); await ctrl.editExpense(owner({ id: String(b._id) }, { paymentMode: 'credit' }), r, next);
    assert.deepEqual({ ...(await Expense.findById(b._id).lean()).credit }, { paidAmount: 0, status: 'unpaid' });
  });

  it('rejecting a pending paid bill releases the payment', async () => {
    const b = await Expense.create({ restaurantId: rest._id, supplierId: S, type: 'expense', paymentMode: 'credit', amount: 100, approval: { status: 'pending' }, credit: { paidAmount: 0, status: 'unpaid' } });
    const p = await svc.createPayment({ scope: { restaurantId: String(rest._id) }, supplierId: String(S), amount: 100, mode: 'upi', paidAt: new Date(), recordedBy: {} });
    const r = res(); await ctrl.rejectExpense(owner({ id: String(b._id) }), r, next);
    assert.equal(r.statusCode, 200);
    assert.equal((await SupplierPayment.findById(p._id).lean()).unallocated, 100);
  });
});
