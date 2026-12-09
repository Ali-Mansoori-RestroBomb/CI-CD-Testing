import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Expense from '../models/Expense.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Expense.deleteMany({}); });

test('cashSource defaults to drawer and accepts reserve', async () => {
  const rid = new mongoose.Types.ObjectId();
  const a = await Expense.create({ restaurantId: rid, type: 'expense', amount: 100, paymentMode: 'cash' });
  assert.equal(a.cashSource, 'drawer');
  const b = await Expense.create({ restaurantId: rid, type: 'expense', amount: 100, paymentMode: 'cash', cashSource: 'reserve' });
  assert.equal(b.cashSource, 'reserve');
});
