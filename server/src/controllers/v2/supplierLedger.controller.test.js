import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, ctrl, Bill, Supplier, Restaurant, Expense, PO;
const RID = new mongoose.Types.ObjectId();
const USER = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'supplierLedger' });
  ctrl = await import('./supplierLedger.controller.js');
  Bill = (await import('../../models/v2/SupplierInvoice.js')).default;
  Supplier = (await import('../../models/Supplier.js')).default;
  Restaurant = (await import('../../models/Restaurant.js')).default;
  Expense = (await import('../../models/Expense.js')).default;
  PO = (await import('../../models/v2/PurchaseOrder.js')).default;
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Promise.all([Bill, Supplier, Expense, PO].map((m) => m.deleteMany({})));
  await Restaurant.collection.deleteMany({});
  await Restaurant.collection.insertOne({ _id: RID, name: 'R', settings: { timezone: 'Asia/Kolkata' }, flags: { supplierBillsV2: true } });
});

const mockRes = () => ({
  statusCode: 200, body: null, headers: {}, text: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
  setHeader(k, v) { this.headers[k.toLowerCase()] = v; return this; },
  send(t) { this.text = t; return this; },
});
const run = async (fn, { params = {}, body = {}, query = {}, role = 'owner' } = {}) => {
  const res = mockRes();
  await fn({ params: { restaurantId: String(RID), ...params }, body, query, user: { restaurantId: String(RID), id: String(USER), role, name: 'Asha' } }, res, (e) => { throw e; });
  return res;
};
// A bill row written straight to the collection: posting is Phase 2's job and is tested there.
const postedBill = (supplierId, o = {}) => Bill.collection.insertOne({
  restaurantId: RID, supplierId, invoiceNumber: 'A-1', invoiceDate: new Date('2026-09-01T00:00:00Z'), dueDate: null,
  status: 'posted', postedAt: new Date('2026-09-01T06:00:00Z'), source: 'manual', lines: [], files: [],
  totals: { taxable: 1000, grandTotal: 1050 }, poId: null, receiptSeq: null, ...o,
});
const expense = (supplierId, o = {}) => Expense.create({
  restaurantId: RID, type: 'expense', amount: 500, paymentMode: 'upi', supplierId,
  occurredAt: new Date('2026-09-10T06:00:00Z'), approval: { status: 'approved' }, ...o,
});

describe('supplier ledger endpoints', () => {
  it('ledger: opening, bill, payment, running balance and bill status; other suppliers and restaurants stay out', async () => {
    const s = await Supplier.create({ restaurantId: RID, name: 'Anand', openingBalance: 200 });
    const other = await Supplier.create({ restaurantId: RID, name: 'Other' });
    await postedBill(s._id);
    await postedBill(other._id, { invoiceNumber: 'X' });
    await expense(s._id);
    await expense(s._id, { restaurantId: new mongoose.Types.ObjectId() });
    const r = await run(ctrl.supplierLedger, { params: { supplierId: String(s._id) } });
    assert.equal(r.statusCode, 200);
    assert.deepEqual(r.body.entries.map((e) => [e.kind, e.balance]), [['opening', 200], ['bill', 1250], ['payment', 750]]);
    assert.equal(r.body.closingBalance, 750);
    assert.deepEqual(r.body.bills.map((b) => [b.invoiceNumber, b.status]), [['A-1', 'partial']]);
  });

  it('ledger: from/to are restaurant-timezone days; bad range is 400; unknown supplier is 404', async () => {
    const s = await Supplier.create({ restaurantId: RID, name: 'Anand' });
    // 2026-09-30 20:00 UTC is 1 Oct 01:30 in Kolkata — inside an October range.
    await expense(s._id, { occurredAt: new Date('2026-09-30T20:00:00Z') });
    const oct = await run(ctrl.supplierLedger, { params: { supplierId: String(s._id) }, query: { from: '2026-10-01', to: '2026-10-31' } });
    assert.equal(oct.body.entries.length, 1);
    const bad = await run(ctrl.supplierLedger, { params: { supplierId: String(s._id) }, query: { from: '2026-10-05', to: '2026-10-01' } });
    assert.deepEqual([bad.statusCode, bad.body.error], [400, 'From date must be on or before to date']);
    const junk = await run(ctrl.supplierLedger, { params: { supplierId: String(s._id) }, query: { from: 'yesterday' } });
    assert.equal(junk.statusCode, 400);
    for (const from of ['2026-02-31', '2026-13-45']) {
      const impossible = await run(ctrl.supplierLedger, { params: { supplierId: String(s._id) }, query: { from } });
      assert.deepEqual([impossible.statusCode, impossible.body.error], [400, 'That date is not valid']);
    }
    const missing = await run(ctrl.supplierLedger, { params: { supplierId: String(new mongoose.Types.ObjectId()) } });
    assert.deepEqual([missing.statusCode, missing.body.error], [404, 'Supplier not found']);
  });

  it('ledger CSV: header, opening and closing rows, formula-safe cells', async () => {
    const s = await Supplier.create({ restaurantId: RID, name: 'Anand "Dairy"' });
    await expense(s._id, { notes: '=HYPERLINK("x")' });
    const r = await run(ctrl.supplierLedger, { params: { supplierId: String(s._id) }, query: { format: 'csv' } });
    assert.match(r.headers['content-type'], /^text\/csv/);
    assert.match(r.headers['content-disposition'], /attachment; filename="ledger-anand-dairy-/);
    const lines = r.text.trim().split('\n');
    assert.equal(lines[0], 'Date,Type,Details,Debit,Credit,Balance');
    assert.match(lines[1], /^,Opening balance,,,,0.00$/);
    assert.ok(lines[2].includes(`"Payment · UPI · '=HYPERLINK(""x"")"`), lines[2]);
    assert.match(lines.at(-1), /^,Closing balance,,0.00,500.00,-500.00$/);
  });

  it('summary: one row per supplier with purchases and paid in range, balance all-time; inactive shown only with a balance', async () => {
    const a = await Supplier.create({ restaurantId: RID, name: 'A' });
    await Supplier.create({ restaurantId: RID, name: 'Gone', isActive: false });
    const owed = await Supplier.create({ restaurantId: RID, name: 'Gone but owed', isActive: false, openingBalance: 50 });
    await postedBill(a._id, { invoiceDate: new Date('2026-09-05T00:00:00Z') });
    await postedBill(a._id, { invoiceNumber: 'A-0', invoiceDate: new Date('2026-08-05T00:00:00Z') });
    await expense(a._id);
    const r = await run(ctrl.suppliersSummary, { query: { from: '2026-09-01', to: '2026-09-30' } });
    assert.equal(r.statusCode, 200);
    assert.deepEqual(r.body.suppliers.map((x) => x.name), ['A', 'Gone but owed']);
    const row = r.body.suppliers[0];
    assert.deepEqual([row.purchases, row.paid, row.balance], [1050, 500, 1600]);
    assert.equal(r.body.suppliers[1].supplierId, String(owed._id));
    assert.deepEqual(r.body.range, { from: '2026-09-01', to: '2026-09-30' });
  });

  it('PO delivery without a bill is owed; cash on receipt clears it', async () => {
    const s = await Supplier.create({ restaurantId: RID, name: 'A' });
    const lineId = new mongoose.Types.ObjectId();
    const po = await PO.collection.insertOne({
      restaurantId: RID, supplierId: s._id, poNumber: 'PO-1', status: 'received', createdAt: new Date('2026-09-01'), updatedAt: new Date('2026-09-02'),
      lines: [{ _id: lineId, ingredientId: new mongoose.Types.ObjectId(), qty: 10, receivedQty: 10, unitCost: 100 }],
      receipts: [{ seq: 1, at: new Date('2026-09-02T06:00:00Z'), lines: [{ lineId, arrived: 10, damaged: 0, unitCost: null }], invoiceId: null }],
    });
    const before = await run(ctrl.supplierLedger, { params: { supplierId: String(s._id) } });
    assert.deepEqual(before.body.entries.map((e) => [e.kind, e.debit]), [['delivery', 1000]]);
    await expense(s._id, { amount: 1000, paymentMode: 'cash', poId: po.insertedId, occurredAt: new Date('2026-09-02T06:00:00Z') });
    const after = await run(ctrl.supplierLedger, { params: { supplierId: String(s._id) } });
    assert.deepEqual([after.body.balance, after.body.advance, after.body.overdue], [0, 0, 0]);
  });

  it('loader leaves out voided, rejected and non-expense Expenses and unposted bills', async () => {
    const s = await Supplier.create({ restaurantId: RID, name: 'A' });
    await expense(s._id, { amount: 100 });
    await expense(s._id, { amount: 200, voided: { isVoided: true } });
    await expense(s._id, { amount: 300, approval: { status: 'rejected' } });
    await expense(s._id, { amount: 400, type: 'withdrawal' });
    await expense(s._id, { amount: 500, type: 'deposit' });
    await postedBill(s._id, { invoiceNumber: 'D-1', status: 'draft', postedAt: null });
    const r = await run(ctrl.supplierLedger, { params: { supplierId: String(s._id) } });
    assert.deepEqual(r.body.entries.map((e) => [e.kind, e.credit]), [['payment', 100]]);
    assert.equal(r.body.closingBalance, -100);
    assert.deepEqual(r.body.bills, []);
  });
});

describe('record supplier payment', () => {
  async function owed() {
    const s = await Supplier.create({ restaurantId: RID, name: 'Anand' });
    const b1 = (await postedBill(s._id, { invoiceNumber: 'A-1', invoiceDate: new Date('2026-09-01T00:00:00Z'), totals: { taxable: 300, grandTotal: 300 } })).insertedId;
    const b2 = (await postedBill(s._id, { invoiceNumber: 'A-2', invoiceDate: new Date('2026-09-02T00:00:00Z'), totals: { taxable: 300, grandTotal: 300 } })).insertedId;
    return { s, b1, b2 };
  }
  const pay = (s, body, role) => run(ctrl.recordSupplierPayment, { params: { supplierId: String(s._id) }, body, role });

  it('creates an approved expense, oldest bill first by default, and the ledger reflects it', async () => {
    const { s, b1, b2 } = await owed();
    const r = await pay(s, { amount: 450, paymentMode: 'bank', reference: 'NEFT 123' });
    assert.equal(r.statusCode, 201);
    assert.deepEqual(r.body.payment.invoiceAllocations.map((a) => [String(a.invoiceId), a.amount]), [[String(b1), 300], [String(b2), 150]]);
    assert.equal(r.body.balance, 150);
    const e = await Expense.findById(r.body.payment._id).lean();
    assert.deepEqual([e.type, e.paymentMode, e.approval.status, String(e.supplierId), e.notes, e.paidTo, e.cashSource],
      ['expense', 'bank', 'approved', String(s._id), 'NEFT 123', 'Anand', 'drawer']);
  });

  it('explicit allocations are kept; [] means on account', async () => {
    const { s, b2 } = await owed();
    const r = await pay(s, { amount: 100, paymentMode: 'upi', allocations: [{ invoiceId: String(b2), amount: 100 }] });
    assert.deepEqual(r.body.payment.invoiceAllocations.map((a) => String(a.invoiceId)), [String(b2)]);
    const none = await pay(s, { amount: 50, paymentMode: 'cash', cashSource: 'reserve', allocations: [] });
    assert.deepEqual(none.body.payment.invoiceAllocations, []);
    assert.equal((await Expense.findById(none.body.payment._id).lean()).cashSource, 'reserve');
  });

  it('refuses bad input with the exact message', async () => {
    const { s, b1 } = await owed();
    const cases = [
      [{ amount: 0, paymentMode: 'upi' }, 400, 'Enter the amount paid'],
      [{ amount: 10.005, paymentMode: 'upi' }, 400, 'Amount can have at most 2 decimals'],
      [{ amount: 10, paymentMode: 'credit' }, 400, 'Pick how it was paid'],
      [{ amount: 10, paymentMode: 'upi', paidAt: '2099-01-01' }, 400, 'Payment date cannot be in the future'],
      [{ amount: 10, paymentMode: 'upi', expenseCategoryId: String(new mongoose.Types.ObjectId()) }, 400, 'Pick a valid expense category'],
      [{ amount: 10, paymentMode: 'upi', allocations: [{ invoiceId: String(new mongoose.Types.ObjectId()), amount: 5 }] }, 400, 'Pick a posted bill from this supplier'],
      [{ amount: 10, paymentMode: 'upi', allocations: [{ invoiceId: String(b1), amount: 5 }, { invoiceId: String(b1), amount: 5 }] }, 400, 'Each bill can appear once'],
      [{ amount: 10, paymentMode: 'upi', allocations: [{ invoiceId: String(b1), amount: 20 }] }, 400, 'Allocated more than the amount paid'],
      [{ amount: 500, paymentMode: 'upi', allocations: [{ invoiceId: String(b1), amount: 301 }] }, 400, 'Bill A-1 has only ₹300 left to pay'],
    ];
    for (const [body, code, msg] of cases) {
      const r = await pay(s, body);
      assert.deepEqual([r.statusCode, r.body.error], [code, msg], JSON.stringify(body));
    }
    const cashier = await pay(s, { amount: 10, paymentMode: 'upi' }, 'cashier');
    assert.deepEqual([cashier.statusCode, cashier.body.error], [403, 'Only an owner or manager can record a supplier payment']);
    assert.equal(await Expense.countDocuments({}), 0);
  });

  it('accepts a global or own expense category, and an inactive supplier can still be paid', async () => {
    const ExpenseCategory = (await import('../../models/ExpenseCategory.js')).default;
    const cat = await ExpenseCategory.collection.insertOne({ restaurantId: null, name: 'Raw Material / Purchase', kind: 'expense', archived: false });
    const s = await Supplier.create({ restaurantId: RID, name: 'Old', isActive: false, openingBalance: 100 });
    const r = await pay(s, { amount: 100, paymentMode: 'upi', expenseCategoryId: String(cat.insertedId), paidAt: '2026-09-15' });
    assert.equal(r.statusCode, 201);
    assert.equal(r.body.balance, 0);
  });

  it('F4: a manager payment at or above the expense approval threshold waits for approval; owners never wait', async () => {
    const s = await Supplier.create({ restaurantId: RID, name: 'Anand', openingBalance: 100000 });
    const big = await pay(s, { amount: 2000, paymentMode: 'upi' }, 'manager');
    assert.equal(big.statusCode, 201);
    assert.equal(big.body.pending, true);
    const e1 = await Expense.findById(big.body.payment._id).lean();
    assert.deepEqual([e1.approval.status, e1.approval.by ?? null, e1.approval.at ?? null], ['pending', null, null]);
    assert.equal(big.body.balance, 100000); // a pending payment does not settle anything yet
    const small = await pay(s, { amount: 1999, paymentMode: 'upi' }, 'manager');
    assert.equal(small.body.pending, false);
    assert.equal((await Expense.findById(small.body.payment._id).lean()).approval.status, 'approved');
    const owner = await pay(s, { amount: 50000, paymentMode: 'upi' }, 'owner');
    assert.equal(owner.body.pending, false);
    assert.equal((await Expense.findById(owner.body.payment._id).lean()).approval.status, 'approved');
  });

  it('F4: the threshold comes from the restaurant expense settings', async () => {
    await Restaurant.collection.updateOne({ _id: RID }, { $set: { 'settings.expenses.approvalThreshold': 500 } });
    const s = await Supplier.create({ restaurantId: RID, name: 'Anand', openingBalance: 10000 });
    const r = await pay(s, { amount: 600, paymentMode: 'upi' }, 'manager');
    assert.equal(r.body.pending, true);
  });

  it('M2: the over-bill message shows paise with two decimals', async () => {
    const s = await Supplier.create({ restaurantId: RID, name: 'Anand' });
    const b = (await postedBill(s._id, { invoiceNumber: 'P-1', totals: { taxable: 1234.5, grandTotal: 1234.5 } })).insertedId;
    const r = await pay(s, { amount: 2000, paymentMode: 'upi', allocations: [{ invoiceId: String(b), amount: 1500 }] });
    assert.deepEqual([r.statusCode, r.body.error], [400, 'Bill P-1 has only ₹1,234.50 left to pay']);
  });
});
