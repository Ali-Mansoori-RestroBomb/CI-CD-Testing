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
  });
});
