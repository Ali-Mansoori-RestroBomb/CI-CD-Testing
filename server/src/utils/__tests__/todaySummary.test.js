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

test('a bill straddling the window boundary counts once, on the day it opened — not fragmented', async () => {
  // Live bug on Jalaram: Dashboard "Today" (6 orders/₹2,283) disagreed with the
  // Orders page because a table seated just before the boundary added a round just
  // after it. Matching each round's own createdAt against [start, end) would count
  // that late round as a whole "today" bill on its own, while its earlier round(s)
  // — and its true revenue — vanish from today's total and get counted as a partial
  // bill on yesterday's window instead.
  const rid = new mongoose.Types.ObjectId();
  const sessionId = new mongoose.Types.ObjectId();
  const boundary = new Date('2026-08-28T00:00:00.000Z');
  await Order.create([
    {
      restaurantId: rid, sessionId, orderNumber: 'ORD-1', orderType: 'dine_in', tableType: 'dine_in',
      status: 'served', paymentMethod: 'cash', total: 300, items: [{ name: 'Thali', quantity: 1, price: 300 }],
      createdAt: new Date(boundary.getTime() - 20 * 60000), // 20 min before the boundary
    },
    {
      restaurantId: rid, sessionId, orderNumber: 'ORD-1-2', orderType: 'dine_in', tableType: 'dine_in',
      status: 'served', paymentMethod: 'cash', total: 100, items: [{ name: 'Roti', quantity: 4, price: 25 }],
      createdAt: new Date(boundary.getTime() + 15 * 60000), // 15 min after the boundary
    },
  ]);

  // Querying the window BEFORE the boundary: the whole bill (both rounds, ₹400) —
  // it opened here, so every round belongs to it regardless of its own timestamp.
  const before = await computeTodaySummary(rid, {
    start: new Date(boundary.getTime() - 6 * 3600e3),
    end: boundary,
  });
  assert.equal(before.totals.orders, 1, 'one bill, not fragmented into an orphan round');
  assert.equal(before.totals.revenue, 400, 'both rounds worth of revenue');

  // Querying the window AFTER the boundary: nothing — the bill opened before it,
  // so the late round alone must not masquerade as a new bill here.
  const after = await computeTodaySummary(rid, {
    start: boundary,
    end: new Date(boundary.getTime() + 6 * 3600e3),
  });
  assert.equal(after.totals.orders, 0, 'the bill belongs to the earlier window, not this one');
  assert.equal(after.totals.revenue, 0);
});

test('byPayment is bill-level, not round-level — a multi-round cash bill is ONE order', async () => {
  // Live mismatch on Jalaram Dashboard: "Orders: 4" next to "Cash · 10 ord" for the
  // same Today window — byPayment summed $sum:1 per ROUND while totals/byChannel
  // already counted per BILL, so a table with several rounds inflated its own
  // payment method's order count every time it added one.
  const rid = new mongoose.Types.ObjectId();
  const now = new Date();
  const sessionId = new mongoose.Types.ObjectId();
  await Order.create([
    { restaurantId: rid, sessionId, orderNumber: 'P-1', orderType: 'dine_in', tableType: 'dine_in',
      status: 'served', paymentMethod: 'cash', total: 100, createdAt: now, items: [{ name: 'A', quantity: 1, price: 100 }] },
    { restaurantId: rid, sessionId, orderNumber: 'P-1-2', orderType: 'dine_in', tableType: 'dine_in',
      status: 'served', paymentMethod: 'cash', total: 50, createdAt: now, items: [{ name: 'B', quantity: 1, price: 50 }] },
    { restaurantId: rid, sessionId, orderNumber: 'P-1-3', orderType: 'dine_in', tableType: 'dine_in',
      status: 'served', paymentMethod: 'cash', total: 25, createdAt: now, items: [{ name: 'C', quantity: 1, price: 25 }] },
  ]);
  const start = new Date(now.getTime() - 3600e3);
  const end = new Date(now.getTime() + 3600e3);
  const s = await computeTodaySummary(rid, { start, end });
  assert.equal(s.totals.orders, 1, 'one bill');
  assert.equal(s.byPayment.cash.orders, 1, 'one bill in the cash bucket too, not 3 rounds');
  assert.equal(s.byPayment.cash.revenue, 175, 'revenue still sums every round');
});
