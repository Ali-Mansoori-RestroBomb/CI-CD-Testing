/**
 * Petty cash FUND on the live drawer: deposited − spent = balance, carried
 * across days (not window-bound), voided/pending entries excluded.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, ShiftReport, Expense, ExpenseCategory, Restaurant, getCurrentShift;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: ShiftReport } = await import('../models/ShiftReport.js'));
  ({ default: Expense } = await import('../models/Expense.js'));
  ({ default: ExpenseCategory } = await import('../models/ExpenseCategory.js'));
  ({ default: Restaurant } = await import('../models/Restaurant.js'));
  await import('../models/Order.js');
  await import('../models/PurchaseOrder.js');
  ({ getCurrentShift } = await import('./shift.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => Promise.all([ShiftReport.deleteMany({}), Expense.deleteMany({}), ExpenseCategory.deleteMany({})]));

const mockRes = () => ({ statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} });
const reqFor = (rid) => ({ params: { restaurantId: String(rid) }, user: { restaurantId: String(rid) } });
const daysAgo = (d) => new Date(Date.now() - d * 86400000);

it('fund = all-time petty deposits − petty spends; other categories and voided/pending stay out', async () => {
  const rid = new mongoose.Types.ObjectId();
  const petty = await ExpenseCategory.create({ restaurantId: rid, name: 'Petty Cash / Miscellaneous', kind: 'expense' });
  const other = await ExpenseCategory.create({ restaurantId: rid, name: 'Utilities', kind: 'expense' });
  await ShiftReport.create({ restaurantId: rid, status: 'open', shiftDate: new Date(), openedAt: new Date(), openingFloat: 0 });

  const approved = { status: 'approved' };
  await Expense.create([
    // Top-up LAST WEEK — the fund carries across days.
    { restaurantId: rid, type: 'deposit', amount: 2000, paymentMode: 'cash', category: petty._id, occurredAt: daysAgo(7), approval: approved },
    { restaurantId: rid, type: 'expense', amount: 300, paymentMode: 'cash', category: petty._id, occurredAt: daysAgo(3), approval: approved },
    { restaurantId: rid, type: 'expense', amount: 150, paymentMode: 'cash', category: petty._id, occurredAt: new Date(), approval: approved },
    // Noise that must NOT count:
    { restaurantId: rid, type: 'expense', amount: 999, paymentMode: 'cash', category: other._id, occurredAt: new Date(), approval: approved },
    { restaurantId: rid, type: 'expense', amount: 500, paymentMode: 'cash', category: petty._id, occurredAt: new Date(), approval: { status: 'pending' } },
    { restaurantId: rid, type: 'expense', amount: 400, paymentMode: 'cash', category: petty._id, occurredAt: new Date(), approval: approved, voided: { isVoided: true } },
  ]);

  const res = mockRes();
  await getCurrentShift(reqFor(rid), res, (e) => { if (e) throw e; });
  assert.equal(res.body.open, true);
  assert.equal(res.body.pettyCash.deposited, 2000);
  assert.equal(res.body.pettyCash.spent, 450);
  assert.equal(res.body.pettyCash.balance, 1550);
});

it('no petty category → zeroed fund (no crash)', async () => {
  const rid = new mongoose.Types.ObjectId();
  await ShiftReport.create({ restaurantId: rid, status: 'open', shiftDate: new Date(), openedAt: new Date(), openingFloat: 0 });
  const res = mockRes();
  await getCurrentShift(reqFor(rid), res, (e) => { if (e) throw e; });
  assert.deepEqual(res.body.pettyCash, { deposited: 0, spent: 0, balance: 0 });
});
