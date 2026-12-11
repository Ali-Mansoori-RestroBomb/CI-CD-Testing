/** getDailyReport: shapes the 9 Teas-style day sheet from Orders + Expense ledger. */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, ShiftReport, Order, Expense, ExpenseCategory, openShift, getDailyReport;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: ShiftReport } = await import('../models/ShiftReport.js'));
  await ShiftReport.syncIndexes();
  ({ default: Order } = await import('../models/Order.js'));
  ({ default: Expense } = await import('../models/Expense.js'));
  ({ default: ExpenseCategory } = await import('../models/ExpenseCategory.js'));
  await import('../models/PurchaseOrder.js');
  await import('../models/Restaurant.js');
  ({ openShift, getDailyReport } = await import('./shift.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({}); });

function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

describe('getDailyReport', () => {
  it('builds dining/online sales + grouped expenses + personal use + cash', async () => {
    const rid = new mongoose.Types.ObjectId();
    const ridStr = String(rid);
    const user = { restaurantId: ridStr, id: String(new mongoose.Types.ObjectId()), name: 'R' };
    // seed a restaurant so name populate works
    await mongoose.connection.collection('restaurants').insertOne({ _id: rid, name: '9 Teas' });
    const veg = await ExpenseCategory.create({ restaurantId: rid, name: 'Vegetables & Fruits', kind: 'expense', pnlGroup: 'cogs' });
    const draw = await ExpenseCategory.create({ restaurantId: rid, name: 'Owner Withdrawal / Drawings', kind: 'withdrawal', pnlGroup: 'excluded' });

    await openShift({ params: { restaurantId: ridStr }, user, body: { openingFloat: 900 } }, mockRes(), (e) => { if (e) throw e; });

    // sales: cash 620, upi 600 (dine-in), swiggy 500
    await Order.create({ restaurantId: rid, orderNumber: 'O1', orderType: 'dine_in', total: 620, paymentMethod: 'cash', status: 'served' });
    await Order.create({ restaurantId: rid, orderNumber: 'O2', orderType: 'dine_in', total: 600, paymentMethod: 'upi', status: 'served' });
    await Order.create({ restaurantId: rid, orderNumber: 'O3', orderType: 'delivery', total: 500, paymentMethod: 'online', source: 'swiggy', status: 'served' });

    const approved = { status: 'approved' };
    // stock expense (Tomato 1kg ₹50) + a withdrawal ₹300
    await Expense.create({ restaurantId: rid, type: 'expense', amount: 50, paymentMode: 'cash', approval: approved, category: veg._id, inventoryItems: [{ ingredientId: new mongoose.Types.ObjectId(), name: 'Tomato', quantity: 1, unit: 'kg', amount: 50 }], occurredAt: new Date() });
    await Expense.create({ restaurantId: rid, type: 'withdrawal', amount: 300, paymentMode: 'cash', approval: approved, category: draw._id, subCategory: 'Amit bhaiya', occurredAt: new Date() });

    const res = mockRes();
    await getDailyReport({ params: { restaurantId: ridStr }, user }, res, (e) => { if (e) throw e; });
    const r = res.body;
    assert.equal(r.hasData, true);
    assert.equal(r.restaurantName, '9 Teas');
    assert.equal(r.dining.cash, 620);
    assert.equal(r.dining.upi, 600);
    assert.equal(r.online.swiggy, 500);
    assert.equal(r.expenses.total, 50);
    assert.equal(r.expenses.groups[0].category, 'Vegetables & Fruits');
    assert.equal(r.expenses.groups[0].items[0].name, 'Tomato');
    assert.equal(r.expenses.groups[0].items[0].qty, 1);
    assert.equal(r.personalUse.total, 300);
    assert.equal(r.personalUse.items[0].name, 'Amit bhaiya');
    // cash in hand = 900 + 620 - 50 - 300 = 1170
    assert.equal(r.cash.cashInHand, 1170);
    assert.equal(r.cash.cashInDrawer, null); // still open
  });

  it('shows non-cash (UPI) expenses in the report but excludes them from cash-in-hand', async () => {
    const rid = new mongoose.Types.ObjectId();
    const ridStr = String(rid);
    const user = { restaurantId: ridStr, id: String(new mongoose.Types.ObjectId()), name: 'R' };
    await mongoose.connection.collection('restaurants').insertOne({ _id: rid, name: 'Kebabji' });
    const gas = await ExpenseCategory.create({ restaurantId: rid, name: 'Gas', kind: 'expense', pnlGroup: 'cogs' });
    await openShift({ params: { restaurantId: ridStr }, user, body: { openingFloat: 0 } }, mockRes(), (e) => { if (e) throw e; });
    await Order.create({ restaurantId: rid, orderNumber: 'O1', orderType: 'dine_in', total: 1000, paymentMethod: 'cash', status: 'served' });
    const approved = { status: 'approved' };
    await Expense.create({ restaurantId: rid, type: 'expense', amount: 700, paymentMode: 'upi', approval: approved, category: gas._id, subCategory: 'Gas', occurredAt: new Date() });
    await Expense.create({ restaurantId: rid, type: 'expense', amount: 100, paymentMode: 'cash', approval: approved, category: gas._id, subCategory: 'Coal', occurredAt: new Date() });

    const res = mockRes();
    await getDailyReport({ params: { restaurantId: ridStr }, user }, res, (e) => { if (e) throw e; });
    const r = res.body;
    assert.equal(r.expenses.total, 800, 'EXPENSES section = all modes (700 UPI + 100 cash)');
    assert.equal(r.cash.expenses, 100, 'CASH block − Expenses = cash only');
    assert.equal(r.cash.cashInHand, 900, '0 + 1000 − 100 cash (UPI 700 NOT deducted)');
    const items = r.expenses.groups.flatMap((g) => g.items);
    assert.ok(items.some((i) => i.mode === 'upi'), 'UPI expense present with its mode for display');
  });

  it('reports on a specific past shift via ?shiftId (not the open one)', async () => {
    const rid = new mongoose.Types.ObjectId();
    const ridStr = String(rid);
    const user = { restaurantId: ridStr, id: String(new mongoose.Types.ObjectId()), name: 'R' };
    await mongoose.connection.collection('restaurants').insertOne({ _id: rid, name: 'X' });
    const gas = await ExpenseCategory.create({ restaurantId: rid, name: 'Gas', kind: 'expense' });
    const past = await ShiftReport.create({
      restaurantId: rid, status: 'closed', openingFloat: 0,
      shiftDate: new Date('2026-07-01T00:00:00Z'),
      openedAt: new Date('2026-07-01T00:00:00Z'), closedAt: new Date('2026-07-01T12:00:00Z'),
    });
    // An open shift exists now — shiftId must still target the PAST one.
    await openShift({ params: { restaurantId: ridStr }, user, body: { openingFloat: 0 } }, mockRes(), (e) => { if (e) throw e; });
    await Expense.create({ restaurantId: rid, type: 'expense', amount: 250, paymentMode: 'cash', approval: { status: 'approved' }, category: gas._id, subCategory: 'PastGas', occurredAt: new Date('2026-07-01T06:00:00Z') });

    const res = mockRes();
    await getDailyReport({ params: { restaurantId: ridStr }, user, query: { shiftId: String(past._id) } }, res, (e) => { if (e) throw e; });
    assert.equal(res.body.hasData, true);
    assert.equal(res.body.expenses.total, 250, 'reports the past shift window, not the open shift');
    assert.equal(res.body.status, 'closed');
  });

  it('split-tender order credits only its CASH slice to dining.cash (not the whole bill)', async () => {
    const rid = new mongoose.Types.ObjectId();
    const ridStr = String(rid);
    const user = { restaurantId: ridStr, id: String(new mongoose.Types.ObjectId()), name: 'R' };
    await mongoose.connection.collection('restaurants').insertOne({ _id: rid, name: 'SplitCafe' });
    await openShift({ params: { restaurantId: ridStr }, user, body: { openingFloat: 0 } }, mockRes(), (e) => { if (e) throw e; });
    // ₹247 split: ₹100 cash + ₹147 UPI (top-level collapses to 'manual').
    await Order.create({
      restaurantId: rid, orderNumber: 'S1', orderType: 'dine_in', total: 247, paymentMethod: 'manual', status: 'served',
      payment: { status: 'paid', split: [{ method: 'cash', amount: 100 }, { method: 'upi', amount: 147 }] },
    });
    const res = mockRes();
    await getDailyReport({ params: { restaurantId: ridStr }, user }, res, (e) => { if (e) throw e; });
    assert.equal(res.body.dining.cash, 100, 'only the ₹100 cash slice hits dining.cash');
    assert.equal(res.body.dining.upi, 147, 'the ₹147 UPI slice tracked separately');
    assert.equal(res.body.cash.cashInHand, 100, 'cash-in-hand reflects only the cash slice');
    assert.equal(res.body.digital.salesIn, 147, 'the UPI slice of a split bill is digital money in');
  });

  it('digital block: UPI/card sales in − digital expenses/withdrawals = net to bank (all stores, cash untouched)', async () => {
    const rid = new mongoose.Types.ObjectId();
    const ridStr = String(rid);
    const user = { restaurantId: ridStr, id: String(new mongoose.Types.ObjectId()), name: 'R' };
    await mongoose.connection.collection('restaurants').insertOne({ _id: rid, name: 'DigiCafe' });
    const gas = await ExpenseCategory.create({ restaurantId: rid, name: 'Gas', kind: 'expense' });
    const draw = await ExpenseCategory.create({ restaurantId: rid, name: 'Drawings', kind: 'withdrawal' });
    await openShift({ params: { restaurantId: ridStr }, user, body: { openingFloat: 0 } }, mockRes(), (e) => { if (e) throw e; });
    // sales: UPI 12400 (to bank) + cash 500 (drawer only)
    await Order.create({ restaurantId: rid, orderNumber: 'D1', orderType: 'dine_in', total: 12400, paymentMethod: 'upi', status: 'served' });
    await Order.create({ restaurantId: rid, orderNumber: 'D2', orderType: 'dine_in', total: 500, paymentMethod: 'cash', status: 'served' });
    const approved = { status: 'approved' };
    // UPI expense 1150 + UPI withdrawal 500 (both out of bank) + cash expense 200 (drawer only)
    await Expense.create({ restaurantId: rid, type: 'expense', amount: 1150, paymentMode: 'upi', approval: approved, category: gas._id, occurredAt: new Date() });
    await Expense.create({ restaurantId: rid, type: 'withdrawal', amount: 500, paymentMode: 'upi', approval: approved, category: draw._id, occurredAt: new Date() });
    await Expense.create({ restaurantId: rid, type: 'expense', amount: 200, paymentMode: 'cash', approval: approved, category: gas._id, occurredAt: new Date() });

    const res = mockRes();
    await getDailyReport({ params: { restaurantId: ridStr }, user }, res, (e) => { if (e) throw e; });
    const r = res.body;
    assert.ok(r.digital, 'digital reconciliation block present for every store');
    assert.equal(r.digital.upiSales, 12400);
    assert.equal(r.digital.cardSales, 0);
    assert.equal(r.digital.salesIn, 12400, 'UPI + card + online collected');
    assert.equal(r.digital.expenses, 1150, 'only non-cash, non-credit expenses');
    assert.equal(r.digital.withdrawals, 500, 'only non-cash, non-credit withdrawals');
    assert.equal(r.digital.netToBank, 10750, '12400 − 1150 − 500');
    // the cash drawer must be completely unaffected by the digital movements
    assert.equal(r.cash.cashInHand, 300, '0 + 500 cash sale − 200 cash expense');
    assert.equal(r.cash.expenses, 200, 'cash block sees only the cash expense');
  });

  it('extended report OFF by default: no cash-to-bank / retained-float fields', async () => {
    const rid = new mongoose.Types.ObjectId();
    const ridStr = String(rid);
    const user = { restaurantId: ridStr, id: String(new mongoose.Types.ObjectId()), name: 'R' };
    await mongoose.connection.collection('restaurants').insertOne({ _id: rid, name: 'PlainCafe' });
    await openShift({ params: { restaurantId: ridStr }, user, body: { openingFloat: 0 } }, mockRes(), (e) => { if (e) throw e; });
    const res = mockRes();
    await getDailyReport({ params: { restaurantId: ridStr }, user }, res, (e) => { if (e) throw e; });
    assert.equal(res.body.extendedReport, false);
    assert.equal(res.body.cash.cashToBank, undefined, 'no bank-out for a standard restaurant');
    assert.equal(res.body.cash.retainedFloat, undefined);
  });

  it('extended report ON (flag): grand total + cash-to-bank = counted − retained float', async () => {
    const rid = new mongoose.Types.ObjectId();
    const ridStr = String(rid);
    const user = { restaurantId: ridStr, id: String(new mongoose.Types.ObjectId()), name: 'R' };
    await mongoose.connection.collection('restaurants').insertOne({ _id: rid, name: '9 Teas Virar', flags: { dailyReportBankOut: true } });
    // A closed shift: opening 500, counted 800, kept 500 for tomorrow → bank 300.
    const shift = await ShiftReport.create({
      restaurantId: rid, status: 'closed', openingFloat: 500, retainedFloat: 500,
      shiftDate: new Date('2026-07-22T00:00:00Z'),
      openedAt: new Date('2026-07-22T02:00:00Z'), closedAt: new Date('2026-07-22T18:00:00Z'),
      paymentSummary: { cash: { actual: 800, expected: 500, variance: 300 } },
    });
    // A dine-in ₹1000 UPI + swiggy ₹500 within the window → grand total 1500.
    await Order.create({ restaurantId: rid, orderNumber: 'G1', orderType: 'dine_in', total: 1000, paymentMethod: 'upi', status: 'served', createdAt: new Date('2026-07-22T06:00:00Z') });
    await Order.create({ restaurantId: rid, orderNumber: 'G2', orderType: 'delivery', total: 500, paymentMethod: 'online', source: 'swiggy', status: 'served', createdAt: new Date('2026-07-22T07:00:00Z') });

    const res = mockRes();
    await getDailyReport({ params: { restaurantId: ridStr }, user, query: { shiftId: String(shift._id) } }, res, (e) => { if (e) throw e; });
    assert.equal(res.body.extendedReport, true);
    assert.equal(res.body.grandTotalSale, 1500, 'dining 1000 + swiggy 500');
    assert.equal(res.body.cash.retainedFloat, 500);
    assert.equal(res.body.cash.cashToBank, 300, 'counted 800 − retained 500');
  });

  it('classifies an unsettled order (no payment method) as unpaid, not online', async () => {
    const rid = new mongoose.Types.ObjectId();
    const ridStr = String(rid);
    const user = { restaurantId: ridStr, id: String(new mongoose.Types.ObjectId()), name: 'R' };
    await mongoose.connection.collection('restaurants').insertOne({ _id: rid, name: 'Y' });
    await openShift({ params: { restaurantId: ridStr }, user, body: { openingFloat: 0 } }, mockRes(), (e) => { if (e) throw e; });
    // Order still cooking / table open — no paymentMethod yet.
    await Order.create({ restaurantId: rid, orderNumber: 'U1', orderType: 'dine_in', total: 400, status: 'preparing' });
    // A genuinely online-paid order.
    await Order.create({ restaurantId: rid, orderNumber: 'U2', orderType: 'dine_in', total: 200, paymentMethod: 'online', status: 'served' });

    const res = mockRes();
    await getDailyReport({ params: { restaurantId: ridStr }, user }, res, (e) => { if (e) throw e; });
    assert.equal(res.body.dining.unpaid, 400, 'no-payment order is unpaid');
    assert.equal(res.body.dining.online, 200, 'only an explicit online payment is online');
  });

  it('date is the drawer\'s business day, not the close instant (auto-closed at the boundary)', async () => {
    const rid = new mongoose.Types.ObjectId();
    const ridStr = String(rid);
    const user = { restaurantId: ridStr, id: String(new mongoose.Types.ObjectId()), name: 'R' };
    await mongoose.connection.collection('restaurants').insertOne({ _id: rid, name: 'Z', settings: { businessDayStart: '00:00' } });
    // 28 Oct 00:00 IST = 27 Oct 18:30Z; closed at the next boundary, 29 Oct 00:00 IST.
    const shift = await ShiftReport.create({
      restaurantId: rid, status: 'closed', openingFloat: 0,
      shiftDate: new Date('2026-10-27T18:30:00Z'),
      openedAt: new Date('2026-10-27T18:30:00Z'), closedAt: new Date('2026-10-28T18:30:00Z'),
    });
    const res = mockRes();
    await getDailyReport({ params: { restaurantId: ridStr }, user, query: { shiftId: String(shift._id) } }, res, (e) => { if (e) throw e; });
    assert.equal(res.body.date, '2026-10-28');
  });

  it('date honours a 05:00 businessDayStart: 03:00 IST belongs to the previous day', async () => {
    const rid = new mongoose.Types.ObjectId();
    const ridStr = String(rid);
    const user = { restaurantId: ridStr, id: String(new mongoose.Types.ObjectId()), name: 'R' };
    await mongoose.connection.collection('restaurants').insertOne({ _id: rid, name: 'Z', settings: { businessDayStart: '05:00' } });
    // 28 Oct 03:00 IST = 27 Oct 21:30Z -> business day 27 Oct.
    const shift = await ShiftReport.create({
      restaurantId: rid, status: 'closed', openingFloat: 0,
      shiftDate: new Date('2026-10-27T21:30:00Z'),
      openedAt: new Date('2026-10-27T21:30:00Z'), closedAt: new Date('2026-10-28T23:30:00Z'),
    });
    const res = mockRes();
    await getDailyReport({ params: { restaurantId: ridStr }, user, query: { shiftId: String(shift._id) } }, res, (e) => { if (e) throw e; });
    assert.equal(res.body.date, '2026-10-27');
  });
});
