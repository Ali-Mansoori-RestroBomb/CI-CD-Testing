import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Expense from '../models/Expense.js';
import Restaurant from '../models/Restaurant.js';
import { computeCashPosition } from './cashPosition.service.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Promise.all([Order.deleteMany({}), Expense.deleteMany({}), Restaurant.deleteMany({})]);
});

test('computes cumulative + today for both pools; reserve-paid still reduces cash-in-hand', async () => {
  const rid = new mongoose.Types.ObjectId();
  const now = new Date();
  const old = new Date(Date.now() - 5 * 24 * 3600_000); // clearly a prior business day

  // Raw inserts so createdAt/occurredAt are exactly as set (bypass Mongoose timestamps +
  // required-field validation).
  await Restaurant.collection.insertOne({
    _id: rid, name: 'T', settings: { businessDayStart: 0, cashRegister: { fixedFloat: 2000 } },
  });
  await Order.collection.insertMany([
    { restaurantId: rid, status: 'served', paymentMethod: 'cash', total: 5000, createdAt: old },
    { restaurantId: rid, status: 'served', paymentMethod: 'cash', total: 4000, createdAt: now },
    { restaurantId: rid, status: 'served', paymentMethod: 'upi', total: 8000, createdAt: old },
    { restaurantId: rid, status: 'served', paymentMethod: 'upi', total: 6000, createdAt: now },
  ]);
  const exp = (amount, paymentMode, at, cashSource) => ({
    restaurantId: rid, type: 'expense', amount, paymentMode, cashSource,
    occurredAt: at, approval: { status: 'approved' },
  });
  await Expense.collection.insertMany([
    exp(1500, 'cash', old, 'drawer'),    // reduces cash-in-hand
    exp(3000, 'cash', now, 'reserve'),   // reserve-paid: STILL reduces cash-in-hand total
    exp(1000, 'upi', now, 'drawer'),     // reduces cash-in-bank
  ]);

  const pos = await computeCashPosition(rid);
  assert.equal(pos.cashInHand.total, 4500); // 5000 + 4000 - 1500 - 3000
  assert.equal(pos.cashInHand.today, 1000); // 4000 - 3000
  assert.equal(pos.cashInBank.total, 13000); // 8000 + 6000 - 1000
  assert.equal(pos.cashInBank.today, 5000); // 6000 - 1000
  assert.equal(pos.float, 2000);
});

test('businessDayStart as the STRING Mongoose actually stores (schema type String, default "00:00") — "today" must not silently become "all-time"', async () => {
  // The test above seeds businessDayStart as a raw *number* via collection.insertOne,
  // bypassing the schema entirely — Restaurant.settings.businessDayStart is
  // `{ type: String, default: '00:00' }`, so every real restaurant's value here is a
  // string. Passing that string straight into businessDayStartFor's numeric-minutes
  // math produces an Invalid Date, and Mongo's $gte against an Invalid Date matches
  // every document — so cashInHand.today silently equals cashInHand.total instead of
  // being scoped to today.
  const rid = new mongoose.Types.ObjectId();
  const now = new Date();
  const old = new Date(Date.now() - 5 * 24 * 3600_000);

  await Restaurant.collection.insertOne({
    _id: rid, name: 'T', settings: { businessDayStart: '00:00', cashRegister: { fixedFloat: 0 } },
  });
  await Order.collection.insertMany([
    { restaurantId: rid, orderNumber: 'ORD-OLD1', status: 'served', paymentMethod: 'cash', total: 5000, createdAt: old },
    { restaurantId: rid, orderNumber: 'ORD-NOW1', status: 'served', paymentMethod: 'cash', total: 4000, createdAt: now },
  ]);

  const pos = await computeCashPosition(rid);
  assert.equal(pos.cashInHand.total, 9000); // 5000 (old) + 4000 (today)
  assert.equal(pos.cashInHand.today, 4000); // today's sale ONLY — the old one must not count
});
