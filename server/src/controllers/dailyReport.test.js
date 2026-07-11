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
});
