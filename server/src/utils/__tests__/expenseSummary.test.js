import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Expense from '../../models/Expense.js';
import { computeExpenseSummary } from '../expenseSummary.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

test('sums expenses by type and paymentMode in window', async () => {
  const rid = new mongoose.Types.ObjectId();
  const now = new Date();
  await Expense.create([
    { restaurantId: rid, type: 'expense', amount: 100, paymentMode: 'cash', occurredAt: now },
    { restaurantId: rid, type: 'expense', amount: 50, paymentMode: 'upi', occurredAt: now },
    { restaurantId: rid, type: 'withdrawal', amount: 200, paymentMode: 'cash', occurredAt: now },
    { restaurantId: rid, type: 'expense', amount: 999, paymentMode: 'cash', occurredAt: now, approval: { status: 'rejected' } },
  ]);
  const s = await computeExpenseSummary(rid, { start: new Date(now.getTime() - 3600e3), end: new Date(now.getTime() + 3600e3) });
  assert.equal(s.expense, 150);      // rejected excluded
  assert.equal(s.withdrawal, 200);
  assert.equal(s.byPaymentMode.cash, 300);
  assert.equal(s.byPaymentMode.upi, 50);
});
