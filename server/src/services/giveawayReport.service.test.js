import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Order, buildGiveawayBreakdown;
const at = (day, h = 6) => new Date(`2026-07-${String(day).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00.000Z`);

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Order } = await import('../models/Order.js'));
  ({ buildGiveawayBreakdown } = await import('./giveawayReport.service.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({}); });

describe('buildGiveawayBreakdown', () => {
  it('aggregates internal punches by dish, staff, and reason within the window', async () => {
    const rid = new mongoose.Types.ObjectId();
    const staffA = new mongoose.Types.ObjectId();
    // in-window internal punches
    await Order.create({ restaurantId: rid, orderNumber: 'I1', orderType: 'counter', total: 0, status: 'served', createdAt: at(10), internal: { isInternal: true, reason: 'staff_meal', staffId: staffA, staffName: 'Ramesh', costValue: 40, menuValue: 90 }, items: [{ name: 'Samosa', quantity: 1, price: 90 }] });
    await Order.create({ restaurantId: rid, orderNumber: 'I2', orderType: 'counter', total: 0, status: 'served', createdAt: at(11), internal: { isInternal: true, reason: 'staff_meal', staffId: staffA, staffName: 'Ramesh', costValue: 20, menuValue: 50 }, items: [{ name: 'Samosa', quantity: 2, price: 25 }] });
    await Order.create({ restaurantId: rid, orderNumber: 'I3', orderType: 'counter', total: 0, status: 'served', createdAt: at(12), internal: { isInternal: true, reason: 'complimentary', staffId: new mongoose.Types.ObjectId(), staffName: 'Sita', costValue: 10, menuValue: 30 }, items: [{ name: 'Tea', quantity: 1, price: 30 }] });
    // excluded: cancelled, non-internal, out-of-window
    await Order.create({ restaurantId: rid, orderNumber: 'I4', orderType: 'counter', total: 0, status: 'cancelled', createdAt: at(11), internal: { isInternal: true, reason: 'staff_meal', staffId: staffA, staffName: 'Ramesh', costValue: 99, menuValue: 99 }, items: [{ name: 'Samosa', quantity: 1, price: 99 }] });
    await Order.create({ restaurantId: rid, orderNumber: 'S1', orderType: 'counter', total: 200, status: 'served', createdAt: at(11), items: [{ name: 'Samosa', quantity: 1, price: 200 }] });
    await Order.create({ restaurantId: rid, orderNumber: 'I5', orderType: 'counter', total: 0, status: 'served', createdAt: at(25), internal: { isInternal: true, reason: 'staff_meal', staffId: staffA, staffName: 'Ramesh', costValue: 5, menuValue: 5 }, items: [{ name: 'Samosa', quantity: 1, price: 5 }] });

    const out = await buildGiveawayBreakdown(rid, at(9), at(13));
    assert.equal(out.total.count, 3);
    assert.equal(out.total.cost, 70);   // 40+20+10
    assert.equal(out.total.menu, 170);  // 90+50+30
    const samosa = out.byDish.find((d) => d.name === 'Samosa');
    assert.equal(samosa.qty, 3);        // 1 + 2 (cancelled/sale/out-of-window excluded)
    assert.equal(samosa.menu, 140);     // 1*90 + 2*25
    const ramesh = out.byStaff.find((s) => s.staffName === 'Ramesh');
    assert.equal(ramesh.count, 2); assert.equal(ramesh.menu, 140);
    const meal = out.byReason.find((r) => r.reason === 'staff_meal');
    assert.equal(meal.count, 2); assert.equal(meal.menu, 140);
    // byDish sorted by menu desc
    assert.ok(out.byDish[0].menu >= out.byDish[out.byDish.length - 1].menu);
  });

  it('returns zeroed totals and empty arrays for an empty window', async () => {
    const out = await buildGiveawayBreakdown(new mongoose.Types.ObjectId(), at(1), at(2));
    assert.deepEqual(out.total, { count: 0, cost: 0, menu: 0 });
    assert.deepEqual(out.byDish, []);
    assert.deepEqual(out.byStaff, []);
    assert.deepEqual(out.byReason, []);
    assert.deepEqual(out.lines, []);
  });

  // `lines` is the merged ledger: one entry per give-away ticket, carrying its own dish rows —
  // the single table that replaces the three by-dish/by-staff/by-reason breakdowns.
  it('returns one line per give-away ticket with its dishes, staff and reason', async () => {
    const rid = new mongoose.Types.ObjectId();
    const staffA = new mongoose.Types.ObjectId();
    await Order.create({ restaurantId: rid, orderNumber: 'I1', orderType: 'counter', total: 0, status: 'served', createdAt: at(10), internal: { isInternal: true, reason: 'staff_meal', staffId: staffA, staffName: 'Anita Patel', costValue: 40, menuValue: 379 }, items: [{ name: 'Pasta in Pink Sauce', quantity: 1, price: 279 }, { name: 'Omelette', quantity: 1, price: 100 }] });
    await Order.create({ restaurantId: rid, orderNumber: 'I2', orderType: 'counter', total: 0, status: 'served', createdAt: at(11), internal: { isInternal: true, reason: 'complimentary', costValue: 10, menuValue: 280 }, items: [{ name: 'Cappuccino', quantity: 1, price: 180 }, { name: 'Omelette', quantity: 1, price: 100 }] });
    // excluded exactly as the aggregates exclude them
    await Order.create({ restaurantId: rid, orderNumber: 'I3', orderType: 'counter', total: 0, status: 'cancelled', createdAt: at(11), internal: { isInternal: true, reason: 'staff_meal', staffId: staffA, staffName: 'Anita Patel', costValue: 99, menuValue: 99 }, items: [{ name: 'Samosa', quantity: 1, price: 99 }] });
    await Order.create({ restaurantId: rid, orderNumber: 'S1', orderType: 'counter', total: 200, status: 'served', createdAt: at(11), items: [{ name: 'Samosa', quantity: 1, price: 200 }] });
    await Order.create({ restaurantId: rid, orderNumber: 'I4', orderType: 'counter', total: 0, status: 'served', createdAt: at(25), internal: { isInternal: true, reason: 'owner', costValue: 5, menuValue: 5 }, items: [{ name: 'Samosa', quantity: 1, price: 5 }] });

    const out = await buildGiveawayBreakdown(rid, at(9), at(13));
    assert.equal(out.lines.length, 2);

    // sorted by menu value desc
    const [first, second] = out.lines;
    assert.equal(first.staffName, 'Anita Patel');
    assert.equal(first.reason, 'staff_meal');
    assert.equal(first.menu, 379);
    assert.equal(first.cost, 40);
    assert.deepEqual(first.at, at(10));
    assert.deepEqual(first.items, [
      { name: 'Pasta in Pink Sauce', qty: 1, menu: 279 },
      { name: 'Omelette', qty: 1, menu: 100 },
    ]);

    // no staff recorded on the punch → 'Unknown', matching the byStaff fallback
    assert.equal(second.staffName, 'Unknown');
    assert.equal(second.reason, 'complimentary');
    assert.equal(second.menu, 280);

    // ticket menu values reconcile with the overall total
    assert.equal(out.lines.reduce((s, l) => s + l.menu, 0), out.total.menu);
  });
});
