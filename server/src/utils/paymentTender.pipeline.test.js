/**
 * Integration test: the split-aware tenderProjectStages pipeline runs in real MongoDB
 * (validates the $let/$map/$unwind expression), via computeTodaySummary's byPayment.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Order, computeTodaySummary;
const rid = new mongoose.Types.ObjectId();

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Order } = await import('../models/Order.js'));
  ({ computeTodaySummary } = await import('./todaySummary.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });

describe('tenderProjectStages via computeTodaySummary.byPayment', () => {
  it('distributes a split order across cash + upi; folds a plain manual into cash', async () => {
    const now = new Date();
    // Every row has to be genuinely settled: byPayment counts only paid bills
    // (settledMatch, ./orderRollup.js). Two of these used to carry a paymentMethod
    // but no payment.status, so they were silently excluded and the assertion below
    // was measuring almost nothing.
    await Order.create([
      // Plain cash order — ₹200 all cash.
      {
        restaurantId: rid, orderNumber: 'ORD-1', orderType: 'counter', tableType: 'counter',
        status: 'served', total: 200, paymentMethod: 'cash',
        payment: { status: 'paid', paidAt: now },
        items: [{ name: 'A', quantity: 1, price: 200 }], createdAt: now,
      },
      // Split order — ₹247 total, paid ₹100 cash + ₹147 upi (top-level collapses to manual).
      {
        restaurantId: rid, orderNumber: 'ORD-2', orderType: 'counter', tableType: 'counter',
        status: 'served', total: 247, paymentMethod: 'manual',
        payment: { status: 'paid', paidAt: now, split: [{ method: 'cash', amount: 100 }, { method: 'upi', amount: 147 }] },
        items: [{ name: 'B', quantity: 1, price: 247 }], createdAt: now,
      },
      // Legacy manual (no split) — ₹50 must fold into cash.
      {
        restaurantId: rid, orderNumber: 'ORD-3', orderType: 'counter', tableType: 'counter',
        status: 'served', total: 50, paymentMethod: 'manual',
        payment: { status: 'paid', paidAt: now },
        items: [{ name: 'C', quantity: 1, price: 50 }], createdAt: now,
      },
    ]);

    const start = new Date(now.getTime() - 3600_000);
    const end = new Date(now.getTime() + 3600_000);
    const summary = await computeTodaySummary(rid, { start, end });

    // cash = 200 (plain) + 100 (split cash) + 50 (folded manual) = 350
    assert.equal(Math.round(summary.byPayment.cash.revenue), 350, 'cash revenue');
    // upi = 147 (split upi slice only — NOT the whole ₹247)
    assert.equal(Math.round(summary.byPayment.upi.revenue), 147, 'upi revenue');
    assert.equal(Math.round(summary.byPayment.card.revenue), 0, 'no card');
    // Grand revenue conserved: 350 + 147 = 497 = 200 + 247 + 50
    const paid = summary.byPayment.cash.revenue + summary.byPayment.upi.revenue;
    assert.equal(Math.round(paid), 497, 'split slices sum back to the bills total');
  });
});
