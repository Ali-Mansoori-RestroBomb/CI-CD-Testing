import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, ShiftReport, Order, Expense, SupplierPayment, openShift, getCurrentShift, getDailyReport;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: ShiftReport } = await import('../models/ShiftReport.js'));
  await ShiftReport.syncIndexes();
  ({ default: Order } = await import('../models/Order.js'));
  ({ default: Expense } = await import('../models/Expense.js'));
  ({ default: SupplierPayment } = await import('../models/SupplierPayment.js'));
  await import('../models/Supplier.js'); // registered for supplierCashOut's populate('supplierId')
  await import('../models/ExpenseCategory.js'); // registered for entries[].category populate
  await import('../models/PurchaseOrder.js');   // registered for creditPOs populate
  ({ openShift, getCurrentShift, getDailyReport } = await import('./shift.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await Promise.all([ShiftReport.deleteMany({}), Order.deleteMany({}), Expense.deleteMany({}), SupplierPayment.deleteMany({})]); });

function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }
const uid = () => String(new mongoose.Types.ObjectId());

describe('getCurrentShift', () => {
  it('returns open:false when no drawer is open', async () => {
    const rid = new mongoose.Types.ObjectId();
    const res = mockRes();
    await getCurrentShift({ params: { restaurantId: String(rid) }, user: { restaurantId: String(rid) } }, res, (e) => { if (e) throw e; });
    assert.equal(res.body.open, false);
  });

  it('aggregates cash math for an open drawer', async () => {
    const rid = new mongoose.Types.ObjectId();
    const ridStr = String(rid);
    const user = { restaurantId: ridStr, id: uid(), name: 'R' };
    await openShift({ params: { restaurantId: ridStr }, user, body: { openingFloat: 2000 } }, mockRes(), (e) => { if (e) throw e; });

    // cash sale ₹8450, upi sale ₹4200 (in window)
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-1', orderType: 'counter', total: 8450, paymentMethod: 'cash', status: 'served' });
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-2', orderType: 'counter', total: 4200, paymentMethod: 'upi', status: 'served' });
    // cancelled order excluded
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-3', orderType: 'counter', total: 999, paymentMethod: 'cash', status: 'cancelled' });
    // cash expense ₹1200, withdrawal ₹500
    const approved = { status: 'approved' };
    await Expense.create({ restaurantId: rid, type: 'expense', amount: 1200, paymentMode: 'cash', approval: approved, paidTo: 'Veg', occurredAt: new Date() });
    await Expense.create({ restaurantId: rid, type: 'withdrawal', amount: 500, paymentMode: 'cash', approval: approved, occurredAt: new Date() });
    // non-cash expense: shown in the feed but NOT deducted from the cash drawer.
    await Expense.create({ restaurantId: rid, type: 'expense', amount: 300, paymentMode: 'upi', approval: approved, occurredAt: new Date() });
    // non-cash withdrawal (bank) — counts toward digital money-out too.
    await Expense.create({ restaurantId: rid, type: 'withdrawal', amount: 700, paymentMode: 'bank', approval: approved, occurredAt: new Date() });
    // credit expense — pay-later, NOT money out yet: excluded from digitalOut totals.
    await Expense.create({ restaurantId: rid, type: 'expense', amount: 900, paymentMode: 'credit', approval: approved, occurredAt: new Date() });

    const res = mockRes();
    await getCurrentShift({ params: { restaurantId: ridStr }, user }, res, (e) => { if (e) throw e; });
    assert.equal(res.body.open, true);
    assert.equal(res.body.cash.sales, 8450);
    assert.equal(res.body.cash.expenses, 1200);
    assert.equal(res.body.cash.withdrawals, 500);
    assert.equal(res.body.cash.expected, 2000 + 8450 - 1200 - 500); // 8750 — UPI ₹300 NOT deducted
    assert.equal(res.body.digital.upi, 4200);
    assert.equal(res.body.digital.total, 4200);                 // upi+card+online
    assert.equal(res.body.inAllTotal, 8750 + 4200);             // cash expected + digital
    // Digital money-out summary: UPI ₹300 expense + bank ₹700 withdrawal.
    // Credit (pay-later) is NOT money out yet, so the ₹900 row is excluded.
    assert.equal(res.body.digitalOut.expenses, 300);
    assert.equal(res.body.digitalOut.withdrawals, 700);
    assert.equal(res.body.digitalOut.total, 1000);
    // Money-out feed includes ALL modes: 2 cash + UPI expense + bank withdrawal + credit expense.
    const moneyOut = res.body.entries.filter((e) => e.kind !== 'sale');
    assert.equal(moneyOut.length, 5);
    // The two cash movements are channel 'cash'; the UPI expense is a non-cash (online) entry
    // carrying its mode — visible in the feed but excluded from the cash-drawer math above.
    assert.equal(moneyOut.filter((e) => e.channel === 'cash').length, 2);
    const upiExpense = moneyOut.find((e) => e.mode === 'upi');
    assert.ok(upiExpense, 'UPI expense appears in the entries feed');
    assert.equal(upiExpense.channel, 'online');
    const sales = res.body.entries.filter((e) => e.kind === 'sale');
    assert.equal(sales.length, 2);
    assert.equal(sales.filter((s) => s.channel === 'online').length, 1); // the UPI order
  });

  it('subtracts a drawer-cash supplier payment from expected and lists it as an entry', async () => {
    const rid = new mongoose.Types.ObjectId();
    const ridStr = String(rid);
    const user = { restaurantId: ridStr, id: uid(), name: 'R' };
    await openShift({ params: { restaurantId: ridStr }, user, body: { openingFloat: 2000 } }, mockRes(), (e) => { if (e) throw e; });

    // Outlet cash-drawer supplier payment — money out of the drawer, never an expense.
    await SupplierPayment.create({
      restaurantId: rid, supplierId: new mongoose.Types.ObjectId(),
      amount: 100, mode: 'cash', cashSource: 'drawer', paidAt: new Date(),
    });

    const res = mockRes();
    await getCurrentShift({ params: { restaurantId: ridStr }, user }, res, (e) => { if (e) throw e; });
    assert.equal(res.body.open, true);
    assert.equal(res.body.cash.supplierPayments, 100);
    assert.equal(res.body.cash.expected, 2000 - 100);
    const supplierEntry = res.body.entries.find((e) => e.kind === 'supplier_payment');
    assert.ok(supplierEntry, 'supplier payment appears in the entries feed');
    assert.equal(supplierEntry.amount, 100);
  });
});

describe('getDailyReport', () => {
  it('subtracts a drawer-cash supplier payment from cashInHand and surfaces the total', async () => {
    const rid = new mongoose.Types.ObjectId();
    const ridStr = String(rid);
    const user = { restaurantId: ridStr, id: uid(), name: 'R' };
    await openShift({ params: { restaurantId: ridStr }, user, body: { openingFloat: 2000 } }, mockRes(), (e) => { if (e) throw e; });

    await SupplierPayment.create({
      restaurantId: rid, supplierId: new mongoose.Types.ObjectId(),
      amount: 100, mode: 'cash', cashSource: 'drawer', paidAt: new Date(),
    });

    const res = mockRes();
    await getDailyReport({ params: { restaurantId: ridStr }, query: {}, user }, res, (e) => { if (e) throw e; });
    assert.equal(res.body.hasData, true);
    assert.equal(res.body.cash.supplierPayments, 100);
    assert.equal(res.body.cash.cashInHand, 2000 - 100);
  });
});
