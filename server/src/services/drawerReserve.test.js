import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Expense from '../models/Expense.js';
import { buildCloseReportFields } from './drawerClose.service.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Expense.deleteMany({}); });

test('reserve-paid cash expense does not reduce drawer expected cash', async () => {
  const rid = new mongoose.Types.ObjectId();
  const start = new Date(Date.now() - 3600_000), end = new Date();
  const base = { restaurantId: rid, type: 'expense', paymentMode: 'cash', occurredAt: new Date(),
    approval: { status: 'approved' } };
  await Expense.create({ ...base, amount: 200, cashSource: 'drawer' });   // hits drawer
  await Expense.create({ ...base, amount: 3000, cashSource: 'reserve' });  // must NOT hit drawer

  const fields = await buildCloseReportFields(rid, {
    shiftStart: start, shiftEnd: end, openingFloat: 1000, actualCash: null, notes: '', denominations: [],
  });
  // expected = float(1000) + cashSales(0) + deposits(0) - cashExpenses(200 only) - withdrawals(0)
  assert.equal(fields.paymentSummary.cash.expected, 800);
  assert.equal(fields.paymentSummary.cash.expenses, 200);
});
