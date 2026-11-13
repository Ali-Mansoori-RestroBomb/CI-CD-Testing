import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// July 2026 in Asia/Kolkata, no business-day offset. All timestamps below are
// chosen at 06:00Z (= 11:30 IST) so the business-day key is unambiguous.
const at = (day, h = 6) => new Date(`2026-07-${String(day).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00.000Z`);

describe('masterRegister.service — core ledger', () => {
  let mongod, Restaurant, ShiftReport, Order, Expense, ExpenseCategory, TableSession, PurchaseOrder, Supplier, Staff, svc, rid, restaurant;
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ShiftReport = (await import('../models/ShiftReport.js')).default;
    Order = (await import('../models/Order.js')).default;
    Expense = (await import('../models/Expense.js')).default;
    ExpenseCategory = (await import('../models/ExpenseCategory.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    PurchaseOrder = (await import('../models/PurchaseOrder.js')).default;
    Supplier = (await import('../models/Supplier.js')).default;
    Staff = (await import('../models/Staff.js')).default;
    svc = await import('./masterRegister.service.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}), ShiftReport.deleteMany({}), Order.deleteMany({}),
      Expense.deleteMany({}), ExpenseCategory.deleteMany({}), TableSession.deleteMany({}),
      PurchaseOrder.deleteMany({}), Supplier.deleteMany({}),
    ]);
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

  test('money out, give-aways, statement and leak panels', async () => {
    const catUtil = await ExpenseCategory.create({ restaurantId: rid, name: 'Utilities', kind: 'expense' });
    const catBank = await ExpenseCategory.create({ restaurantId: rid, name: 'Bank Deposit', kind: 'withdrawal' });
    const catOwner = await ExpenseCategory.create({ restaurantId: rid, name: 'Owner Withdrawal / Drawings', kind: 'withdrawal' });

    await ShiftReport.create({ restaurantId: rid, shiftDate: at(6), openedAt: at(6, 3), closedAt: at(6, 16), closedByName: 'Ramesh', openingFloat: 1000, status: 'closed', paymentSummary: { cash: { expected: 5000, actual: 5000, variance: 0 } } });

    // Money out on day 6: cash expense 400, UPI (digital) expense 250,
    // personal use 300 (owner drawing), deposit-in 500, bank-out 2000.
    await Expense.create([
      { restaurantId: rid, type: 'expense', amount: 400, paymentMode: 'cash', category: catUtil._id, occurredAt: at(6, 7), approval: { status: 'approved' } },
      { restaurantId: rid, type: 'expense', amount: 250, paymentMode: 'upi', category: catUtil._id, occurredAt: at(6, 8), approval: { status: 'approved' } },
      { restaurantId: rid, type: 'withdrawal', amount: 300, paymentMode: 'cash', category: catOwner._id, occurredAt: at(6, 9), approval: { status: 'approved' } },
      { restaurantId: rid, type: 'deposit', amount: 500, paymentMode: 'cash', category: null, occurredAt: at(6, 10), approval: { status: 'approved' } },
      { restaurantId: rid, type: 'withdrawal', amount: 2000, paymentMode: 'cash', category: catBank._id, occurredAt: at(6, 17), approval: { status: 'approved' } },
      // voided + pending must be excluded
      { restaurantId: rid, type: 'expense', amount: 9999, paymentMode: 'cash', category: catUtil._id, occurredAt: at(6, 7), approval: { status: 'approved' }, voided: { isVoided: true } },
      { restaurantId: rid, type: 'expense', amount: 8888, paymentMode: 'cash', category: catUtil._id, occurredAt: at(6, 7), approval: { status: 'pending' } },
    ]);

    // Discounted cash bill settled by Suresh on day 6.
    // TableSession requires tableId, and its payment subdoc requires method+amount.
    await TableSession.create({ restaurantId: rid, tableId: new mongoose.Types.ObjectId(), status: 'closed', closedBy: 'Suresh', discountAmount: 120, payment: { status: 'paid', method: 'cash', amount: 1000, paidAt: at(6, 12) } });
    // closedBy stored as a Staff._id must resolve to the staff name, not a bare ObjectId.
    const priya = await Staff.create({ restaurantId: rid, name: 'Priya', email: 'priya@x.c', role: 'cashier', passwordHash: 'h' });
    await TableSession.create({ restaurantId: rid, tableId: new mongoose.Types.ObjectId(), status: 'closed', closedBy: String(priya._id), discountAmount: 200, payment: { status: 'paid', method: 'cash', amount: 1500, paidAt: at(6, 12) } });
    // closedBy = the restaurant id (the owner account) must resolve to 'Owner'.
    await TableSession.create({ restaurantId: rid, tableId: new mongoose.Types.ObjectId(), status: 'closed', closedBy: String(rid), discountAmount: 80, payment: { status: 'paid', method: 'cash', amount: 600, paidAt: at(6, 12) } });

    // Internal punch + cancelled order on day 6
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-0100', orderType: 'counter', status: 'served', paymentMethod: null, subtotal: 0, total: 0, internal: { isInternal: true, reason: 'staff_meal', staffName: 'Amit', menuValue: 150, costValue: 60 }, createdAt: at(6, 13), items: [{ name: 'Samosa', quantity: 2, price: 50 }, { name: 'Tea', quantity: 1, price: 50 }] });
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-0101', orderType: 'counter', status: 'cancelled', paymentMethod: null, subtotal: 500, total: 500, createdAt: at(6, 14), items: [{ name: 'Tea', quantity: 1, price: 500 }] });

    // Credit PO received in the month
    const sup = await Supplier.create({ restaurantId: rid, name: 'VeggieCo' });
    await PurchaseOrder.create({ restaurantId: rid, supplierId: sup._id, paymentStatus: 'unpaid', receivedAt: at(6, 11), totalAmount: 3200 });

    const out = await svc.buildMasterRegister(rid, restaurant, '2026-07');
    const d6 = out.days.find((d) => d.date === '2026-07-06');
    assert.equal(d6.expCash, 400);
    assert.equal(d6.expDigital, 250);
    assert.equal(d6.personalUse, 300);
    assert.equal(d6.depositsIn, 500);
    assert.equal(d6.bankOut, 2000);
    assert.equal(d6.discounts, 400); // 120 (Suresh) + 200 (Priya) + 80 (Owner)
    assert.equal(d6.internalMenu, 150);
    assert.equal(d6.internalCount, 1);
    assert.equal(d6.cancelledAmount, 500);
    assert.equal(d6.cancelledCount, 1);

    // Statement totals
    assert.equal(out.statement.out.expCash, 400);
    assert.equal(out.statement.out.expDigital, 250);
    assert.equal(out.statement.out.personalUse, 300);
    assert.equal(out.statement.out.bankOut, 2000);
    assert.equal(out.statement.in.depositsIn, 500);
    assert.equal(out.statement.giveaways.discounts, 400);
    assert.equal(out.statement.giveaways.internalMenu, 150);
    assert.equal(out.statement.giveaways.cancelledAmount, 500);
    assert.equal(out.statement.cashAudit.expected, 5000);
    assert.equal(out.statement.cashAudit.counted, 5000);
    assert.equal(out.statement.cashAudit.variance, 0);
    assert.equal(out.statement.cashAudit.daysNotCounted, 0);
    assert.equal(out.statement.cashAudit.daysNeverOpened, 0);

    // Leak panels
    // Sorted by amount desc; ids resolved to names, restaurant-id → 'Owner'
    assert.deepEqual(out.leaks.discountsByStaff, [
      { name: 'Priya', amount: 200, bills: 1 },
      { name: 'Suresh', amount: 120, bills: 1 },
      { name: 'Owner', amount: 80, bills: 1 },
    ]);
    assert.equal(out.leaks.internalByStaff[0].staffName, 'Amit');
    assert.equal(out.leaks.internalByStaff[0].menu, 150);
    assert.equal(out.leaks.internalByReason[0].reason, 'staff_meal');
    // Given-away dishes: Samosa ×2 @50 = 100 (leads), Tea ×1 @50 = 50
    assert.equal(out.leaks.internalByDish[0].name, 'Samosa');
    assert.equal(out.leaks.internalByDish[0].qty, 2);
    assert.equal(out.leaks.internalByDish[0].menu, 100);
    assert.equal(out.leaks.internalByDish[1].name, 'Tea');
    assert.equal(out.leaks.internalByDish[1].menu, 50);
    assert.equal(out.leaks.creditPOs.total, 3200);
    assert.equal(out.leaks.creditPOs.items[0].supplierName, 'VeggieCo');
  });

  test('float continuity: flags a break, tolerates recorded bank deposits', async () => {
    const catBank = await ExpenseCategory.create({ restaurantId: rid, name: 'Bank Deposit', kind: 'withdrawal' });
    // (Days 8–10: must be in the past — the ledger omits future days of the current month.)
    // Day 8 closes counted 8000
    await ShiftReport.create({ restaurantId: rid, shiftDate: at(8), openedAt: at(8, 3), closedAt: at(8, 16), closedByName: 'R', openingFloat: 1000, status: 'closed', paymentSummary: { cash: { expected: 8000, actual: 8000, variance: 0 } } });
    // 6000 banked that evening (recorded) → 2000 should remain as float
    await Expense.create({ restaurantId: rid, type: 'withdrawal', amount: 6000, paymentMode: 'cash', category: catBank._id, occurredAt: at(8, 18), approval: { status: 'approved' } });
    // Day 9 opens with 2000 → continuous, no break
    await ShiftReport.create({ restaurantId: rid, shiftDate: at(9), openedAt: at(9, 3), closedAt: at(9, 16), closedByName: 'R', openingFloat: 2000, status: 'closed', paymentSummary: { cash: { expected: 4000, actual: 4000, variance: 0 } } });
    // Day 10 opens with 1500 but day 9 counted 4000 and nothing was banked → break of −2500
    await ShiftReport.create({ restaurantId: rid, shiftDate: at(10), openedAt: at(10, 3), closedAt: at(10, 16), closedByName: 'R', openingFloat: 1500, status: 'closed', paymentSummary: { cash: { expected: 3000, actual: 3000, variance: 0 } } });

    const out = await svc.buildMasterRegister(rid, restaurant, '2026-07');
    const d9 = out.days.find((d) => d.date === '2026-07-09');
    const d10 = out.days.find((d) => d.date === '2026-07-10');
    assert.equal(d9.flags.floatBreak, false);
    assert.equal(d10.flags.floatBreak, true);
    assert.equal(d10.flags.floatGap, -2500);
    assert.equal(out.statement.cashAudit.floatBreaks, 1);
  });
  test('paid to suppliers comes from each saved drawer close', async () => {
    await ShiftReport.create({ restaurantId: rid, shiftDate: at(5), openedAt: at(5, 3), closedAt: at(5, 12), closedByName: 'R', openingFloat: 1000, status: 'closed', paymentSummary: { cash: { expected: 2000, actual: 2000, variance: 0, supplierPayments: 300 } } });
    await ShiftReport.create({ restaurantId: rid, shiftDate: at(5), openedAt: at(5, 12), closedAt: at(5, 16), closedByName: 'R', openingFloat: 1000, status: 'closed', paymentSummary: { cash: { expected: 1500, actual: 1500, variance: 0, supplierPayments: 200 } } });
    await ShiftReport.create({ restaurantId: rid, shiftDate: at(6), openedAt: at(6, 3), closedAt: at(6, 16), closedByName: 'R', openingFloat: 1000, status: 'closed', paymentSummary: { cash: { expected: 900, actual: 900, variance: 0 } } });
    const out = await svc.buildMasterRegister(rid, restaurant, '2026-07');
    const d5 = out.days.filter((d) => d.date === '2026-07-05');
    assert.deepEqual(d5.map((d) => d.supplierPayments), [300, 200]); // per close — each is its own drawer
    assert.equal(out.days.find((d) => d.date === '2026-07-06').supplierPayments, 0);
    assert.equal(out.days.find((d) => d.date === '2026-07-04').supplierPayments, null); // no close
    assert.equal(out.statement.out.supplierPayments, 500);
  });
});
