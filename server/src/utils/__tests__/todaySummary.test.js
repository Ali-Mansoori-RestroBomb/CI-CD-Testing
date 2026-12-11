import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Order from '../../models/Order.js';
import { computeTodaySummary } from '../todaySummary.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

test('computeTodaySummary rolls up settled orders at bill level', async () => {
  const rid = new mongoose.Types.ObjectId();
  const now = new Date();
  await Order.create([
    { restaurantId: rid, status: 'served', total: 200, paymentMethod: 'cash', orderType: 'dine_in', createdAt: now, items: [{ name: 'Tea', quantity: 2, price: 100 }], payment: { status: 'paid', paidAt: now } },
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

test('a running table contributes nothing until settled', async () => {
  // The Jalaram request this pins: revenue is recognized at settlement, not at
  // punch. A table that has been ordered from but not yet paid must not show up
  // in "today's sales" at all, no matter how long it's been open.
  const rid = new mongoose.Types.ObjectId();
  const now = new Date();
  await Order.create({
    restaurantId: rid, status: 'served', total: 500, paymentMethod: 'cash',
    orderType: 'dine_in', createdAt: now, items: [{ name: 'Thali', quantity: 1, price: 500 }],
    // No payment.status: still running.
  });
  const start = new Date(now.getTime() - 3600e3);
  const end = new Date(now.getTime() + 3600e3);
  const s = await computeTodaySummary(rid, { start, end });
  assert.equal(s.totals.orders, 0, 'an unsettled table must not count toward orders');
  assert.equal(s.totals.revenue, 0, 'an unsettled table must not count toward revenue');
  assert.equal(s.byChannel.dine_in.revenue, 0);
  assert.equal(s.byPayment.cash.revenue, 0, 'nothing is "cash" revenue yet — it has not been collected');
});

test('a bill punched before midnight but settled after it counts entirely on the new day', async () => {
  // The exact scenario from the request: a table punched at 11:50 PM, still
  // running past midnight, gets another round after midnight, and isn't settled
  // until after midnight too. The whole bill belongs to the day it was PAID, not
  // the day it was opened — the reverse of resolveBillKeysInWindow's punch-time
  // attribution, which still governs the operational (pipeline/cancelledTotals)
  // facets but no longer the revenue ones.
  const rid = new mongoose.Types.ObjectId();
  const sessionId = new mongoose.Types.ObjectId();
  const boundary = new Date('2026-08-28T00:00:00.000Z'); // midnight
  const paidAt = new Date(boundary.getTime() + 30 * 60000); // 00:30, after midnight

  await Order.create([
    {
      restaurantId: rid, sessionId, orderNumber: 'ORD-1', orderType: 'dine_in', tableType: 'dine_in',
      status: 'served', total: 300, items: [{ name: 'Thali', quantity: 1, price: 300 }],
      createdAt: new Date(boundary.getTime() - 10 * 60000), // 11:50 PM — before midnight
      payment: { status: 'paid', method: 'cash', paidAt },
    },
    {
      restaurantId: rid, sessionId, orderNumber: 'ORD-1-2', orderType: 'dine_in', tableType: 'dine_in',
      status: 'served', total: 100, items: [{ name: 'Roti', quantity: 4, price: 25 }],
      createdAt: new Date(boundary.getTime() + 15 * 60000), // 00:15 — after midnight
      payment: { status: 'paid', method: 'cash', paidAt }, // settled together, same moment
    },
  ]);

  // The OLD day's window (business day that ended at `boundary`): nothing —
  // even though the bill opened there, it wasn't settled until the new day.
  const oldDay = await computeTodaySummary(rid, {
    start: new Date(boundary.getTime() - 6 * 3600e3),
    end: boundary,
  });
  assert.equal(oldDay.totals.orders, 0, 'unsettled-as-of-the-old-day bill must not count on the old day');
  assert.equal(oldDay.totals.revenue, 0);

  // The NEW day's window: the whole bill, both rounds, one bill.
  const newDay = await computeTodaySummary(rid, {
    start: boundary,
    end: new Date(boundary.getTime() + 6 * 3600e3),
  });
  assert.equal(newDay.totals.orders, 1, 'one bill, dated by when it was paid');
  assert.equal(newDay.totals.revenue, 400, 'both rounds worth of revenue, on the day it was settled');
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
      status: 'served', paymentMethod: 'cash', total: 100, createdAt: now, items: [{ name: 'A', quantity: 1, price: 100 }], payment: { status: 'paid', paidAt: now } },
    { restaurantId: rid, sessionId, orderNumber: 'P-1-2', orderType: 'dine_in', tableType: 'dine_in',
      status: 'served', paymentMethod: 'cash', total: 50, createdAt: now, items: [{ name: 'B', quantity: 1, price: 50 }], payment: { status: 'paid', paidAt: now } },
    { restaurantId: rid, sessionId, orderNumber: 'P-1-3', orderType: 'dine_in', tableType: 'dine_in',
      status: 'served', paymentMethod: 'cash', total: 25, createdAt: now, items: [{ name: 'C', quantity: 1, price: 25 }], payment: { status: 'paid', paidAt: now } },
  ]);
  const start = new Date(now.getTime() - 3600e3);
  const end = new Date(now.getTime() + 3600e3);
  const s = await computeTodaySummary(rid, { start, end });
  assert.equal(s.totals.orders, 1, 'one bill');
  assert.equal(s.byPayment.cash.orders, 1, 'one bill in the cash bucket too, not 3 rounds');
  assert.equal(s.byPayment.cash.revenue, 175, 'revenue still sums every round');
});

test('pipeline (kitchen chip counts) still reflects what is punched, unaffected by settlement', async () => {
  // Operational facets answer "what's currently in the kitchen", not "what have we
  // collected" — a running, unpaid order must still show up here so staff can see it.
  const rid = new mongoose.Types.ObjectId();
  const now = new Date();
  await Order.create({
    restaurantId: rid, status: 'preparing', total: 150, orderType: 'dine_in',
    createdAt: now, items: [{ name: 'Dosa', quantity: 1, price: 150 }],
    // No payment.status — still running, but the pipeline must still count it.
  });
  const start = new Date(now.getTime() - 3600e3);
  const end = new Date(now.getTime() + 3600e3);
  const s = await computeTodaySummary(rid, { start, end });
  assert.equal(s.pipeline.preparing, 1, 'an unpaid but actively-cooking order still shows in the pipeline');
  assert.equal(s.totals.orders, 0, 'but it still contributes zero to revenue until settled');
});

test('BUG-004: a voided line is excluded from Top Items, not just the bill total', async () => {
  // voidOrderItem removes a cancelled line from order.total (computeSessionBill
  // skips it), but Top Items unwound every item with no voided check — so a
  // dish cancelled post-settlement kept showing its old qty/revenue here even
  // after the bill itself shrank.
  const rid = new mongoose.Types.ObjectId();
  const now = new Date();
  await Order.create({
    restaurantId: rid, status: 'served', orderType: 'counter', tokenMintedAt: now,
    payment: { status: 'paid', paidAt: now },
    items: [
      { name: 'Live Item', quantity: 2, price: 50 },
      {
        name: 'Voided Item', quantity: 3, price: 40,
        billAdjustment: { voided: true, reason: 'cancelled', originalQty: 3, originalPrice: 40, adjustedAt: now },
      },
    ],
    total: 100, // as voidOrderItem would have recomputed it — live item only
  });
  const start = new Date(now.getTime() - 3600e3);
  const end = new Date(now.getTime() + 3600e3);
  const s = await computeTodaySummary(rid, { start, end });
  const names = s.topItems.map((it) => it.name);
  assert.ok(!names.includes('Voided Item'), 'a voided line must not appear in Top Items: ' + JSON.stringify(s.topItems));
  assert.ok(names.includes('Live Item'));
  const live = s.topItems.find((it) => it.name === 'Live Item');
  assert.equal(live.qty, 2);
  assert.equal(live.revenue, 100);
});
