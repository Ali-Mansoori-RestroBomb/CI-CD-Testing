import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Order from '../../models/Order.js';
import { computeTodaySummary } from '../todaySummary.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

test('computeTodaySummary rolls up live orders at bill level', async () => {
  const rid = new mongoose.Types.ObjectId();
  const now = new Date();
  await Order.create([
    { restaurantId: rid, status: 'served', total: 200, paymentMethod: 'cash', orderType: 'dine_in', createdAt: now, items: [{ name: 'Tea', quantity: 2, price: 100 }] },
    { restaurantId: rid, status: 'cancelled', total: 999, orderType: 'dine_in', createdAt: now, items: [] },
  ]);
  const start = new Date(now.getTime() - 3600e3);
  const end = new Date(now.getTime() + 3600e3);
  const s = await computeTodaySummary(rid, { start, end });
  assert.equal(s.totals.orders, 1);       // cancelled excluded
  assert.equal(s.totals.revenue, 200);
  assert.equal(s.totals.cancelled, 1);
  assert.equal(s.byPayment.cash.revenue, 200);
});
