import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, SupplierPayment, Expense, ShiftReport, Supplier;
let supplierCashOut, buildCloseReportFields, computeCashPosition, computeCashFlow, expensesSummary;
let getCurrentShift, getDailyReport;

// Connection + model/controller wiring shared by every describe below — a single
// mongoose connection for the whole file, torn down once at the very end. (Each
// describe's own `before`/`after` is scoped to ITS tests, not the file, so nesting
// connect/disconnect inside one describe would tear the connection down before a
// later describe in the same file ever ran.)
before(async () => {
  mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri());
  Restaurant = (await import('../../models/Restaurant.js')).default;
  SupplierPayment = (await import('../../models/SupplierPayment.js')).default;
  Expense = (await import('../../models/Expense.js')).default;
  ShiftReport = (await import('../../models/ShiftReport.js')).default;
  Supplier = (await import('../../models/Supplier.js')).default;
  ({ supplierCashOut } = await import('./supplierCashOut.js'));
  ({ buildCloseReportFields } = await import('../drawerClose.service.js'));
  ({ computeCashPosition } = await import('../cashPosition.service.js'));
  ({ computeCashFlow } = await import('../../utils/cashFlow.js'));
  ({ expensesSummary } = await import('../../controllers/expenses.controller.js'));
  await import('../../models/ExpenseCategory.js'); // registered for entries[].category populate
  await import('../../models/PurchaseOrder.js');   // registered for creditPOs populate
  ({ getCurrentShift, getDailyReport } = await import('../../controllers/shift.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mockRes() { return { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } }; }

describe('supplier payments in cash math', () => {
  let rest, sup;
  const D = (h) => new Date(`2026-09-20T${String(h).padStart(2, '0')}:00:00Z`);
  beforeEach(async () => {
    await Promise.all([Restaurant, SupplierPayment, Expense, ShiftReport, Supplier].map((M) => M.deleteMany({})));
    rest = await Restaurant.create({ name: 'R', owner: { name: 'O', email: `o${Date.now()}@t.com`, phone: '9', passwordHash: 'h' }, flags: { supplierCredit: false } });
    sup = await Supplier.create({ restaurantId: rest._id, name: 'Vasundhra' });
    const base = { restaurantId: rest._id, supplierId: sup._id };
    await SupplierPayment.create({ ...base, amount: 100, mode: 'cash', cashSource: 'drawer', paidAt: D(6) });
    await SupplierPayment.create({ ...base, amount: 40, mode: 'cash', cashSource: 'reserve', paidAt: D(7) });
    await SupplierPayment.create({ ...base, amount: 25, mode: 'upi', paidAt: D(8) });
    await SupplierPayment.create({ ...base, amount: 999, mode: 'cash', paidAt: D(9), voided: { isVoided: true } });
  });

  it('splits drawer / reserve / bank, skips voided, ignores the flag', async () => {
    const r = await supplierCashOut(rest._id, { from: D(0), to: D(23) });
    assert.deepEqual([r.drawer, r.reserve, r.bank], [100, 40, 25]);
    assert.equal(r.list.length, 3);
    assert.equal(r.list[0].supplierName, 'Vasundhra');
  });

  it('drawer close subtracts only drawer cash', async () => {
    const f = await buildCloseReportFields(rest._id, { shiftStart: D(0), shiftEnd: D(23), openingFloat: 1000, actualCash: null });
    assert.equal(f.paymentSummary.cash.supplierPayments, 100);
    assert.equal(f.paymentSummary.cash.expected, 900);
  });

  it('cash position: hand loses drawer + reserve, bank loses upi', async () => {
    const p = await computeCashPosition(rest._id);
    assert.equal(p.cashInHand.total, -140);
    assert.equal(p.cashInBank.total, -25);
  });

  it('chain cash flow counts outlet cash payments', async () => {
    const c = await computeCashFlow(rest._id, { start: D(0), end: D(23) });
    assert.equal(c.cashOutSupplier, 140);
    assert.equal(c.netCash, -140);
  });

  it('expense totals are untouched by payments', async () => {
    const res = { body: null, status() { return this; }, json(d) { this.body = d; return this; } };
    await expensesSummary({ params: { restaurantId: String(rest._id) }, query: {}, user: { restaurantId: String(rest._id) } }, res, (e) => { throw e; });
    assert.equal(res.body.total, 0);
  });
});

describe('fix round 1 — reserve/UPI/supplier-name coverage', () => {
  beforeEach(async () => {
    await Promise.all([Restaurant, SupplierPayment, ShiftReport, Supplier].map((M) => M.deleteMany({})));
  });

  it('drawer close: a cash-from-RESERVE outlet payment leaves expected cash unchanged, supplierPayments 0', async () => {
    const rest2 = await Restaurant.create({ name: 'R2', owner: { name: 'O', email: `o2${Date.now()}@t.com`, phone: '9', passwordHash: 'h' } });
    const sup2 = await Supplier.create({ restaurantId: rest2._id, name: 'Reserve Supplier' });
    await SupplierPayment.create({ restaurantId: rest2._id, supplierId: sup2._id, amount: 60, mode: 'cash', cashSource: 'reserve', paidAt: new Date() });

    const f = await buildCloseReportFields(rest2._id, {
      shiftStart: new Date(Date.now() - 3600_000), shiftEnd: new Date(Date.now() + 3600_000),
      openingFloat: 1000, actualCash: null,
    });
    assert.equal(f.paymentSummary.cash.supplierPayments, 0, 'reserve-paid supplier payment is NOT a drawer deduction');
    assert.equal(f.paymentSummary.cash.expected, 1000, 'expected cash unchanged');
  });

  it('getCurrentShift: a UPI supplier payment leaves cash.expected unchanged and surfaces in digitalOut/netToBank', async () => {
    const rid = new mongoose.Types.ObjectId();
    const ridStr = String(rid);
    const user = { restaurantId: ridStr, id: String(new mongoose.Types.ObjectId()), name: 'R' };
    const windowFrom = new Date(Date.now() - 3600_000);
    await ShiftReport.create({ restaurantId: rid, status: 'open', shiftDate: windowFrom, openedAt: windowFrom, windowFrom, openingFloat: 1000, openedByName: 'R' });
    const sup2 = await Supplier.create({ restaurantId: rid, name: 'UPI Supplier' });
    await SupplierPayment.create({ restaurantId: rid, supplierId: sup2._id, amount: 75, mode: 'upi', paidAt: new Date() });

    const res = mockRes();
    await getCurrentShift({ params: { restaurantId: ridStr }, user }, res, (e) => { if (e) throw e; });
    assert.equal(res.body.open, true);
    assert.equal(res.body.cash.supplierPayments, 0, 'a UPI payment never touches the physical drawer');
    assert.equal(res.body.cash.expected, 1000, 'cash.expected is unaffected by a non-cash supplier payment');
    assert.equal(res.body.digitalOut.supplierPayments, 75);
    assert.equal(res.body.digitalOut.total, 75);
    assert.equal(res.body.digital.netToBank, -75, 'digital sales (0) minus the UPI supplier payment');
  });

  it('getDailyReport: supplierPayments list carries the real Supplier document name', async () => {
    const rid = new mongoose.Types.ObjectId();
    const ridStr = String(rid);
    const user = { restaurantId: ridStr, id: String(new mongoose.Types.ObjectId()), name: 'R' };
    const windowFrom = new Date(Date.now() - 3600_000);
    await ShiftReport.create({ restaurantId: rid, status: 'open', shiftDate: windowFrom, openedAt: windowFrom, windowFrom, openingFloat: 500, openedByName: 'R' });
    const sup2 = await Supplier.create({ restaurantId: rid, name: 'Everest Trading Co.' });
    await SupplierPayment.create({ restaurantId: rid, supplierId: sup2._id, amount: 50, mode: 'cash', cashSource: 'drawer', paidAt: new Date() });

    const res = mockRes();
    await getDailyReport({ params: { restaurantId: ridStr }, query: {}, user }, res, (e) => { if (e) throw e; });
    assert.equal(res.body.hasData, true);
    assert.equal(res.body.supplierPayments.length, 1);
    assert.equal(res.body.supplierPayments[0].name, 'Everest Trading Co.');
    assert.equal(res.body.supplierPayments[0].amount, 50);
  });
});
