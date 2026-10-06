import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, SupplierPayment, Expense, ShiftReport, Supplier;
let supplierCashOut, buildCloseReportFields, computeCashPosition, computeCashFlow, expensesSummary;

describe('supplier payments in cash math', () => {
  let rest, sup;
  const D = (h) => new Date(`2026-09-20T${String(h).padStart(2, '0')}:00:00Z`);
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
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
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
