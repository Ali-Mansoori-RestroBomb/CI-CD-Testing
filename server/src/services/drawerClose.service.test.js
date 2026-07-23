/**
 * Auto day-close: a drawer left open past the business-day boundary is closed
 * automatically AT the boundary, flagged autoClosed, with the same math as a
 * manual close. Orders punched after the boundary belong to the next drawer.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, ShiftReport, Order, Expense, Restaurant, svc;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: ShiftReport } = await import('../models/ShiftReport.js'));
  ({ default: Order } = await import('../models/Order.js'));
  ({ default: Expense } = await import('../models/Expense.js'));
  ({ default: Restaurant } = await import('../models/Restaurant.js'));
  await import('../models/ExpenseCategory.js');
  await import('../models/PurchaseOrder.js');
  svc = await import('./drawerClose.service.js');
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await Promise.all([ShiftReport.deleteMany({}), Order.deleteMany({}), Expense.deleteMany({}), Restaurant.deleteMany({})]); });

async function seedRestaurant(businessDayStart) {
  const uniq = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  return Restaurant.create({
    name: 'AutoClose Cafe', slug: 'ac-' + uniq,
    owner: { name: 'O', email: `o-${uniq}@x.c`, phone: '1', passwordHash: 'h' },
    ...(businessDayStart ? { settings: { businessDayStart } } : {}),
  });
}

// Local-time helper: today at HH:MM (mirrors how openShift computes the boundary).
const at = (dayOffset, h, m = 0) => {
  const d = new Date();
  d.setHours(h, m, 0, 0);
  d.setDate(d.getDate() + dayOffset);
  return d;
};

describe('businessDayStartFor', () => {
  it('returns the most recent boundary at or before now', () => {
    const now = at(0, 10);
    assert.equal(+svc.businessDayStartFor(now, 0), +at(0, 0), 'midnight offset');
    assert.equal(+svc.businessDayStartFor(now, 360), +at(0, 6), '6am offset, after 6am');
    const early = at(0, 4);
    assert.equal(+svc.businessDayStartFor(early, 360), +at(-1, 6), '4am is still yesterday\'s business day');
  });
});

describe('autoCloseOverdueDrawers', () => {
  it('closes yesterday\'s forgotten drawer AT the boundary with the right totals', async () => {
    const r = await seedRestaurant('06:00');
    // Drawer opened yesterday 10:00, never closed.
    await ShiftReport.create({ restaurantId: r._id, status: 'open', shiftDate: at(-1, 10), openedAt: at(-1, 10), windowFrom: at(-1, 10), openingFloat: 500, openedByName: 'Ramesh' });
    // In-window cash order + a post-boundary order (this morning 07:00) that must NOT count.
    await Order.create({ restaurantId: r._id, orderNumber: 'ORD-IN', orderType: 'counter', total: 400, paymentMethod: 'cash', status: 'served', createdAt: at(-1, 20) });
    await Order.create({ restaurantId: r._id, orderNumber: 'ORD-NEXT', orderType: 'counter', total: 999, paymentMethod: 'cash', status: 'served', createdAt: at(0, 7) });

    const closed = await svc.autoCloseOverdueDrawers(at(0, 8));
    assert.equal(closed.length, 1);

    const report = await ShiftReport.findOne({ restaurantId: r._id }).lean();
    assert.equal(report.status, 'closed');
    assert.equal(report.autoClosed, true);
    assert.equal(+new Date(report.closedAt), +at(0, 6), 'closed AT the 6am boundary, not at cron time');
    assert.equal(report.totalRevenue, 400, 'post-boundary order excluded');
    assert.equal(report.paymentSummary.cash.expected, 500 + 400);
    assert.equal(report.paymentSummary.cash.variance, 0, 'no counted cash — variance not implied');
    assert.equal(report.closedByName, 'Auto day-close');
    assert.equal(report.openedByName, 'Ramesh', 'opener is preserved');
  });

  it('a split-tender bill raises expected cash by ONLY its cash portion', async () => {
    const r = await seedRestaurant('06:00');
    const shiftStart = at(-1, 10);
    const shiftEnd = at(0, 6);
    // ₹247 split: ₹100 cash + ₹147 UPI (top-level collapses to 'manual').
    await Order.create({
      restaurantId: r._id, orderNumber: 'ORD-SPLIT', orderType: 'counter',
      total: 247, paymentMethod: 'manual', status: 'served', createdAt: at(-1, 20),
      payment: { status: 'paid', split: [{ method: 'cash', amount: 100 }, { method: 'upi', amount: 147 }] },
    });
    const fields = await svc.buildCloseReportFields(r._id, { shiftStart, shiftEnd, openingFloat: 500, actualCash: 0 });
    // Expected cash = float 500 + cash slice 100 (NOT the whole ₹247).
    assert.equal(fields.paymentSummary.cash.expected, 600, 'only the ₹100 cash slice hits the drawer');
    assert.equal(fields.paymentSummary.upi.total, 147, 'UPI slice tracked separately');
    assert.equal(fields.totalRevenue, 247, 'full bill still counts as revenue');
  });

  it('leaves a drawer opened in the CURRENT business day alone', async () => {
    const r = await seedRestaurant('06:00');
    await ShiftReport.create({ restaurantId: r._id, status: 'open', shiftDate: at(0, 7), openedAt: at(0, 7), windowFrom: at(0, 7), openingFloat: 0 });
    const closed = await svc.autoCloseOverdueDrawers(at(0, 9));
    assert.equal(closed.length, 0);
    const report = await ShiftReport.findOne({ restaurantId: r._id }).lean();
    assert.equal(report.status, 'open');
  });

  it('before the boundary, an overnight drawer stays open (late-night trading)', async () => {
    const r = await seedRestaurant('06:00');
    // Opened yesterday evening; it's 05:00 now — same business day, don't touch.
    await ShiftReport.create({ restaurantId: r._id, status: 'open', shiftDate: at(-1, 20), openedAt: at(-1, 20), windowFrom: at(-1, 20), openingFloat: 0 });
    const closed = await svc.autoCloseOverdueDrawers(at(0, 5));
    assert.equal(closed.length, 0);
  });

  it('a failing drawer does not block the others', async () => {
    const rA = await seedRestaurant('06:00');
    const rB = await seedRestaurant('06:00');
    await ShiftReport.create({ restaurantId: rA._id, status: 'open', shiftDate: at(-1, 10), openedAt: at(-1, 10), openingFloat: 0 });
    // rB's restaurant doc is gone (deleted account) — must be skipped gracefully.
    await ShiftReport.create({ restaurantId: rB._id, status: 'open', shiftDate: at(-1, 10), openedAt: at(-1, 10), openingFloat: 0 });
    await Restaurant.deleteOne({ _id: rB._id });

    const closed = await svc.autoCloseOverdueDrawers(at(0, 8));
    assert.equal(closed.length, 1, 'the healthy drawer still closes');
  });
});
