import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../../models/Restaurant.js';
import Order from '../../models/Order.js';
import Expense from '../../models/Expense.js';
import { dateRangeInTZ } from '../dateRange.js';
import { computeCashFlow } from '../cashFlow.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

test('computeCashFlow sums cash sales + cash expense buckets into netCash', async () => {
  const r = await Restaurant.create({ name: 'A', owner: { name: 'o', email: `a${Date.now()}${Math.random()}@x.com`, phone: '1', passwordHash: 'h' }, settings: { timezone: 'Asia/Kolkata' } });
  const now = new Date();

  await Order.create({ restaurantId: r._id, status: 'served', total: 500, paymentMethod: 'cash', orderType: 'counter', tableType: 'counter', createdAt: now, items: [{ name: 'x', quantity: 1, price: 500 }] });
  await Expense.create({ restaurantId: r._id, type: 'expense', amount: 100, paymentMode: 'cash', occurredAt: now });
  await Expense.create({ restaurantId: r._id, type: 'withdrawal', amount: 50, paymentMode: 'cash', occurredAt: now });

  const ymd = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const { start, end } = dateRangeInTZ(ymd, 'Asia/Kolkata');

  const result = await computeCashFlow(r._id, { start, end });
  assert.equal(result.cashSales, 500);
  assert.equal(result.cashOutExpense, 100);
  assert.equal(result.cashOutWithdrawal, 50);
  assert.equal(result.cashInDeposit, 0);
  assert.equal(result.netCash, 350);
});

test('computeCashFlow excludes rejected/voided expenses and non-cash orders', async () => {
  const r = await Restaurant.create({ name: 'B', owner: { name: 'o', email: `b${Date.now()}${Math.random()}@x.com`, phone: '2', passwordHash: 'h' }, settings: { timezone: 'Asia/Kolkata' } });
  const now = new Date();

  await Order.create({ restaurantId: r._id, status: 'served', total: 999, paymentMethod: 'upi', orderType: 'counter', tableType: 'counter', createdAt: now, items: [{ name: 'x', quantity: 1, price: 999 }] });
  await Expense.create({ restaurantId: r._id, type: 'expense', amount: 200, paymentMode: 'cash', occurredAt: now, approval: { status: 'rejected' } });
  await Expense.create({ restaurantId: r._id, type: 'expense', amount: 300, paymentMode: 'cash', occurredAt: now, voided: { isVoided: true } });

  const ymd = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const { start, end } = dateRangeInTZ(ymd, 'Asia/Kolkata');

  const result = await computeCashFlow(r._id, { start, end });
  assert.equal(result.cashSales, 0);
  assert.equal(result.cashOutExpense, 0);
  assert.equal(result.netCash, 0);
});
