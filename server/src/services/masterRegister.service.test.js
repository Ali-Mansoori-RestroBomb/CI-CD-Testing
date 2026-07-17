import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// July 2026 in Asia/Kolkata, no business-day offset. All timestamps below are
// chosen at 06:00Z (= 11:30 IST) so the business-day key is unambiguous.
const at = (day, h = 6) => new Date(`2026-07-${String(day).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00.000Z`);

describe('masterRegister.service — core ledger', () => {
  let mongod, Restaurant, ShiftReport, Order, svc, rid, restaurant;
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ShiftReport = (await import('../models/ShiftReport.js')).default;
    Order = (await import('../models/Order.js')).default;
    svc = await import('./masterRegister.service.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), ShiftReport.deleteMany({}), Order.deleteMany({})]);
    const r = await Restaurant.create({ name: 'Cafe', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe' });
    rid = r._id;
    restaurant = r.toObject();
  });

  test('jsDayKey maps a UTC instant to the business day in the restaurant TZ', () => {
    // 2026-07-01T20:00Z = 2026-07-02 01:30 IST → key 2026-07-02 with no offset
    assert.equal(svc.jsDayKey(new Date('2026-07-01T20:00:00.000Z'), 'Asia/Kolkata', 0), '2026-07-02');
    // with a 6h business-day offset (day starts 06:00), 01:30 IST still belongs to 2026-07-01
    assert.equal(svc.jsDayKey(new Date('2026-07-01T20:00:00.000Z'), 'Asia/Kolkata', 360), '2026-07-01');
  });

  test('statuses: clean, variance, not_counted, never_opened, off', async () => {
    // Day 1: clean close
    await ShiftReport.create({ restaurantId: rid, shiftDate: at(1), openedAt: at(1, 3), closedAt: at(1, 16), closedByName: 'Ramesh', openingFloat: 1000, status: 'closed', paymentSummary: { cash: { expected: 5000, actual: 5000, variance: 0 } } });
    // Day 2: short by 850
    await ShiftReport.create({ restaurantId: rid, shiftDate: at(2), openedAt: at(2, 3), closedAt: at(2, 16), closedByName: 'Ramesh', openingFloat: 1000, status: 'closed', paymentSummary: { cash: { expected: 6000, actual: 5150, variance: -850 } } });
    // Day 3: auto-closed (nobody counted; variance fake-zero)
    await ShiftReport.create({ restaurantId: rid, shiftDate: at(3), openedAt: at(3, 3), closedAt: at(3, 22), closedByName: 'System', openingFloat: 1000, status: 'closed', autoClosed: true, paymentSummary: { cash: { expected: 4000, actual: 4000, variance: 0 } } });
    // Day 4: never opened — orders exist, no shift
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-0001', orderType: 'counter', status: 'served', paymentMethod: 'cash', subtotal: 900, total: 900, createdAt: at(4), items: [{ name: 'Tea', quantity: 1, price: 900 }] });
    // Day 1 orders (for sales/byMethod on a clean day; 'manual' folds into cash)
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-0002', orderType: 'counter', status: 'served', paymentMethod: 'manual', subtotal: 300, total: 300, createdAt: at(1), items: [{ name: 'Tea', quantity: 1, price: 300 }] });
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-0003', orderType: 'counter', status: 'served', paymentMethod: 'upi', subtotal: 200, total: 200, createdAt: at(1), items: [{ name: 'Tea', quantity: 1, price: 200 }] });
    // Excluded from sales: internal punch + cancelled
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-0004', orderType: 'counter', status: 'served', paymentMethod: null, subtotal: 0, total: 0, internal: { isInternal: true, reason: 'staff_meal', menuValue: 150, costValue: 60 }, createdAt: at(1), items: [{ name: 'Tea', quantity: 1, price: 0 }] });
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-0005', orderType: 'counter', status: 'cancelled', paymentMethod: null, subtotal: 500, total: 500, createdAt: at(1), items: [{ name: 'Tea', quantity: 1, price: 500 }] });

    const out = await svc.buildMasterRegister(rid, restaurant, '2026-07');
    assert.equal(out.month, '2026-07');
    assert.equal(out.timezone, 'Asia/Kolkata');
    const byDate = Object.fromEntries(out.days.map((d) => [d.date, d]));

    const d1 = byDate['2026-07-01'];
    assert.equal(d1.status, 'clean');
    assert.equal(d1.sales, 500);                 // 300 manual→cash + 200 upi; internal + cancelled excluded
    assert.equal(d1.byMethod.cash, 300);
    assert.equal(d1.byMethod.upi, 200);
    assert.equal(d1.cashExpected, 5000);
    assert.equal(d1.cashCounted, 5000);
    assert.equal(d1.variance, 0);
    assert.equal(d1.closedByName, 'Ramesh');

    const d2 = byDate['2026-07-02'];
    assert.equal(d2.status, 'variance');
    assert.equal(d2.variance, -850);

    const d3 = byDate['2026-07-03'];
    assert.equal(d3.status, 'not_counted');
    assert.equal(d3.flags.autoClosed, true);
    assert.equal(d3.cashCounted, null);          // fake-zero must NOT render as a real count
    assert.equal(d3.variance, null);

    const d4 = byDate['2026-07-04'];
    assert.equal(d4.status, 'never_opened');
    assert.equal(d4.flags.neverOpened, true);
    assert.equal(d4.sales, 900);
    assert.equal(d4.cashExpected, null);

    const d5 = byDate['2026-07-05'];
    assert.equal(d5.status, 'off');
    assert.equal(d5.sales, 0);
  });

  test('days list covers the month oldest-first and omits future days', async () => {
    const out = await svc.buildMasterRegister(rid, restaurant, '2026-06');
    assert.equal(out.days.length, 30);           // June 2026 fully in the past → all 30 days
    assert.equal(out.days[0].date, '2026-06-01');
    assert.equal(out.days[29].date, '2026-06-30');
  });

  test('two closes on one day → two rows, order columns only on the first', async () => {
    await ShiftReport.create({ restaurantId: rid, shiftDate: at(10), openedAt: at(10, 3), closedAt: at(10, 9), closedByName: 'A', openingFloat: 500, status: 'closed', paymentSummary: { cash: { expected: 2000, actual: 2000, variance: 0 } } });
    await ShiftReport.create({ restaurantId: rid, shiftDate: at(10), openedAt: at(10, 10), closedAt: at(10, 16), closedByName: 'B', openingFloat: 500, status: 'closed', paymentSummary: { cash: { expected: 3000, actual: 2900, variance: -100 } } });
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-0010', orderType: 'counter', status: 'served', paymentMethod: 'cash', subtotal: 100, total: 100, createdAt: at(10), items: [{ name: 'Tea', quantity: 1, price: 100 }] });
    const out = await svc.buildMasterRegister(rid, restaurant, '2026-07');
    const rows = out.days.filter((d) => d.date === '2026-07-10');
    assert.equal(rows.length, 2);
    assert.equal(rows[0].closedByName, 'A');     // ordered by closedAt
    assert.equal(rows[1].closedByName, 'B');
    assert.equal(rows[0].sales, 100);
    assert.equal(rows[1].sales, null);           // no double counting
  });
});
