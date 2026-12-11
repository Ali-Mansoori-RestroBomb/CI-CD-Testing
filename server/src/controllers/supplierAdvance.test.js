import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// Spec §4.2 "advance use": an advance is spent automatically when a credit bill
// becomes payable (created approved, or approved later), and on demand.
let mongod, Restaurant, Expense, ExpenseCategory, Supplier, SupplierPayment, RestaurantGroup, ChainSupplier, exp, sc, gsc, gfin;
const res = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(d) { this.body = d; return this; } });
const next = (e) => { throw e; };

describe('supplier advance is used', () => {
  let rest, cat, sup;
  before(async () => {
    mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Expense = (await import('../models/Expense.js')).default;
    ExpenseCategory = (await import('../models/ExpenseCategory.js')).default;
    Supplier = (await import('../models/Supplier.js')).default;
    SupplierPayment = (await import('../models/SupplierPayment.js')).default;
    RestaurantGroup = (await import('../models/RestaurantGroup.js')).default;
    ChainSupplier = (await import('../models/ChainSupplier.js')).default;
    exp = await import('./expenses.controller.js');
    sc = await import('./supplierCredit.controller.js');
    gsc = await import('./groupSupplierCredit.controller.js');
    gfin = await import('./groupFinance.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant, Expense, ExpenseCategory, Supplier, SupplierPayment, RestaurantGroup, ChainSupplier].map((M) => M.deleteMany({})));
    rest = await Restaurant.create({ name: 'R', owner: { name: 'O', email: `o${Date.now()}@t.com`, phone: '9', passwordHash: 'h' }, flags: { supplierCredit: true }, settings: { timezone: 'Asia/Kolkata' } });
    cat = await ExpenseCategory.create({ restaurantId: rest._id, name: 'Dairy', kind: 'expense' });
    sup = await Supplier.create({ restaurantId: rest._id, name: 'Vasundhra' });
  });
  const user = (role = 'owner') => ({ id: String(new mongoose.Types.ObjectId()), role, name: role, restaurantId: String(rest._id) });
  const req = (extra = {}, role = 'owner') => ({ params: { restaurantId: String(rest._id), ...(extra.params || {}) }, query: extra.query || {}, body: extra.body || {}, user: extra.user || user(role) });
  const creditBill = (amount, role = 'owner') => {
    const r = res();
    return exp.createExpense(req({ body: { type: 'expense', amount, paymentMode: 'credit', category: String(cat._id), supplierId: String(sup._id) } }, role), r, next).then(() => r);
  };
  const statement = async () => { const s = res(); await sc.getStatement(req({ params: { supplierId: String(sup._id) } }), s, next); return s.body; };
  const dues = async () => { const d = res(); await sc.getDues(req(), d, next); return d.body.suppliers.find((x) => x.supplierId === String(sup._id)); };

  it('smoke: pay 150 against a 120 bill, then a 100 bill takes the 30 advance automatically', async () => {
    const b1 = await creditBill(120);
    const p = res(); await sc.createPaymentHandler(req({ body: { supplierId: String(sup._id), amount: 150, mode: 'upi' } }), p, next);
    assert.equal(p.body.unallocated, 30);
    const st0 = await statement();
    assert.deepEqual(st0.advancePayments, [{ id: String(p.body._id), unallocated: 30 }]);

    const b2 = await creditBill(100);
    assert.equal(b2.statusCode, 201);
    assert.equal(b2.body.credit.paidAmount, 30);
    assert.equal(b2.body.credit.status, 'part_paid');
    assert.equal((await Expense.findById(b1.body._id).lean()).credit.status, 'paid');

    const st = await statement();
    assert.equal(st.closing, 70);
    assert.equal(st.advance, 0);
    assert.deepEqual(st.advancePayments, []);
    const d = await dues();
    assert.equal(d.due, 70);
    assert.equal(d.advance, 0);
  });

  it('a pending (manager) bill takes the advance when the owner approves it', async () => {
    await creditBill(120);
    await sc.createPaymentHandler(req({ body: { supplierId: String(sup._id), amount: 150, mode: 'upi' } }), res(), next);
    const b2 = await creditBill(100, 'manager');
    assert.equal(b2.body.approval.status, 'pending');
    const pay = await SupplierPayment.findOne({}).lean();
    assert.equal(pay.unallocated, 30); // untouched while pending

    const a = res(); await exp.approveExpense(req({ params: { id: String(b2.body._id) } }), a, next);
    assert.equal(a.statusCode, 200);
    assert.equal(a.body.credit.paidAmount, 30);
    assert.equal((await SupplierPayment.findById(pay._id).lean()).unallocated, 0);
  });

  it('flag off: creating a credit bill never touches payments', async () => {
    await creditBill(120);
    const p = await sc.createPaymentHandler(req({ body: { supplierId: String(sup._id), amount: 150, mode: 'upi' } }), res(), next);
    void p;
    await Restaurant.updateOne({ _id: rest._id }, { $set: { 'flags.supplierCredit': false } });
    await creditBill(100);
    assert.equal((await SupplierPayment.findOne({}).lean()).unallocated, 30);
  });

  it('the outlet apply-advance route spends the advance on a bill created before it', async () => {
    // Advance first (no bills), then a bill recorded while the flag was off, then flag on again.
    const p = res(); await sc.createPaymentHandler(req({ body: { supplierId: String(sup._id), amount: 50, mode: 'upi' } }), p, next);
    const bill = await Expense.create({ restaurantId: rest._id, supplierId: sup._id, type: 'expense', paymentMode: 'credit', amount: 80, category: cat._id, credit: { paidAmount: 0, status: 'unpaid' } });
    const st = await statement();
    assert.equal(st.advancePayments.length, 1);
    const a = res(); await sc.applyAdvanceHandler(req({ params: { id: st.advancePayments[0].id } }), a, next);
    assert.equal(a.body.unallocated, 0);
    assert.equal((await Expense.findById(bill._id).lean()).credit.paidAmount, 50);
  });

  describe('chain', () => {
    let g, r2, s2, cs;
    beforeEach(async () => {
      r2 = await Restaurant.create({ name: 'R2', owner: { name: 'O', email: `p${Date.now()}@t.com`, phone: '9', passwordHash: 'h' }, flags: { supplierCredit: true } });
      s2 = await Supplier.create({ restaurantId: r2._id, name: 'Vasundhra' });
      g = await RestaurantGroup.create({ name: 'G', owner: { name: 'O', email: `g${Date.now()}@t.com`, phone: '9', passwordHash: 'h' }, branches: [{ restaurantId: rest._id }, { restaurantId: r2._id }] });
      cs = await ChainSupplier.create({ groupId: g._id, name: 'Vasundhra', links: [{ restaurantId: rest._id, supplierId: sup._id }, { restaurantId: r2._id, supplierId: s2._id }] });
    });
    const creq = (extra = {}) => ({ params: extra.params || {}, query: {}, body: extra.body || {}, user: { id: String(new mongoose.Types.ObjectId()), groupId: String(g._id), name: 'CFO' } });

    it('lists head-office advance and applies it to a new bill', async () => {
      const p = res(); await gsc.createChainPayment(creq({ body: { chainSupplierId: String(cs._id), amount: 60, mode: 'bank' } }), p, next);
      assert.equal(p.body.unallocated, 60);
      const bill = await Expense.create({ restaurantId: r2._id, supplierId: s2._id, type: 'expense', paymentMode: 'credit', amount: 40, credit: { paidAmount: 0, status: 'unpaid' } });
      const l = res(); await gsc.listChainSuppliers(creq(), l, next);
      const row = l.body.chainSuppliers[0];
      assert.equal(row.advance, 60);
      assert.deepEqual(row.advancePayments, [{ id: String(p.body._id), unallocated: 60, headOffice: true }]);

      const a = res(); await gsc.applyChainAdvance(creq({ params: { id: String(p.body._id) } }), a, next);
      assert.equal(a.statusCode, 200);
      assert.equal(a.body.unallocated, 20);
      assert.equal((await Expense.findById(bill._id).lean()).credit.status, 'paid');
    });

    it('also applies an outlet advance of a linked branch', async () => {
      const p = res(); await sc.createPaymentHandler(req({ body: { supplierId: String(sup._id), amount: 25, mode: 'upi' } }), p, next);
      await Expense.create({ restaurantId: rest._id, supplierId: sup._id, type: 'expense', paymentMode: 'credit', amount: 40, credit: { paidAmount: 0, status: 'unpaid' } });
      const l = res(); await gsc.listChainSuppliers(creq(), l, next);
      assert.equal(l.body.chainSuppliers[0].advance, 25);
      const a = res(); await gsc.applyChainAdvance(creq({ params: { id: String(p.body._id) } }), a, next);
      assert.equal(a.body.unallocated, 0);
    });

    it('refuses when the advance would land on a view-only branch', async () => {
      await RestaurantGroup.updateOne({ _id: g._id, 'branches.restaurantId': r2._id }, { $set: { 'branches.$.access': 'view' } });
      const p = await SupplierPayment.create({ groupId: g._id, chainSupplierId: cs._id, amount: 60, paidAt: new Date(), mode: 'bank', allocations: [], unallocated: 60 });
      await Expense.create({ restaurantId: r2._id, supplierId: s2._id, type: 'expense', paymentMode: 'credit', amount: 40, credit: { paidAmount: 0, status: 'unpaid' } });
      const a = res(); await gsc.applyChainAdvance(creq({ params: { id: String(p._id) } }), a, next);
      assert.equal(a.statusCode, 403);
      assert.equal((await SupplierPayment.findById(p._id).lean()).unallocated, 60);
    });

    it('chain approval of a credit bill spends that outlet supplier advance', async () => {
      await sc.createPaymentHandler(req({ body: { supplierId: String(sup._id), amount: 30, mode: 'upi' } }), res(), next);
      const bill = await Expense.create({ restaurantId: rest._id, supplierId: sup._id, type: 'expense', paymentMode: 'credit', amount: 100, approval: { status: 'pending' }, credit: { paidAmount: 0, status: 'unpaid' } });
      const a = res(); await gfin.actGroupApproval(creq({ params: { rid: String(rest._id), expenseId: String(bill._id) }, body: { action: 'approve' } }), a, next);
      assert.equal(a.statusCode, 200);
      assert.equal((await Expense.findById(bill._id).lean()).credit.paidAmount, 30);
    });
  });
});
