/**
 * expensesSummary — DB-backed integration test (mongodb-memory-server).
 *
 * Verifies that GET /restaurants/:rid/expenses/summary?from=ISO&to=ISO:
 *   - includes only approved, non-voided expenses whose occurredAt falls in [from, to)
 *   - excludes: out-of-range, voided-in-range, pending(unapproved)-in-range
 *   - returns correct grand.total/count and byCategory/byMode/byType breakdowns
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 \
 *     src/controllers/expensesSummary.test.js
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// -- helpers -----------------------------------------------------------------

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(d) { this.body = d; return this; },
  };
}

function mockReq({ restaurantId, query = {} } = {}) {
  return {
    params: { restaurantId: String(restaurantId) },
    query,
    body: {},
    user: { id: 'u1', role: 'owner', name: 'Owner', restaurantId: String(restaurantId) },
  };
}

// -- suite -------------------------------------------------------------------

describe('expensesSummary — DB integration', () => {
  let mongoServer;
  let Restaurant, Expense, ExpenseCategory, expensesSummary;
  let restaurantId, catRentId, catSalaryId;

  before(async () => {
    // Minimal env so controllers import cleanly
    process.env.JWT_SECRET = 'test-secret-at-least-32-chars-long-yes';
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);

    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant = (await import('../models/Restaurant.js')).default;
    Expense = (await import('../models/Expense.js')).default;
    ExpenseCategory = (await import('../models/ExpenseCategory.js')).default;
    ({ expensesSummary } = await import('./expenses.controller.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Expense.deleteMany({});
    await ExpenseCategory.deleteMany({});
    await Restaurant.deleteMany({});

    // Create a minimal restaurant
    const r = await Restaurant.create({
      name: 'Test Diner',
      slug: 'test-diner-' + Date.now(),
      owner: {
        name: 'Test Owner',
        email: 'owner-' + Date.now() + '@test.com',
        phone: '9000000000',
        passwordHash: 'hash',
      },
    });
    restaurantId = r._id;

    // Two categories
    const catRent = await ExpenseCategory.create({
      restaurantId,
      name: 'Rent',
      kind: 'expense',
      pnlGroup: 'operating',
    });
    catRentId = catRent._id;

    const catSalary = await ExpenseCategory.create({
      restaurantId,
      name: 'Salary',
      kind: 'expense',
      pnlGroup: 'labour',
    });
    catSalaryId = catSalary._id;
  });

  it('includes only 2 valid in-range approved non-voided expenses, excludes out-of-range / voided / pending', async () => {
    // Date boundary: range is 2026-06-10 in Asia/Kolkata (no businessDayStart → calendar).
    // IST = UTC+05:30, so IST midnight Jun10 = 2026-06-09T18:30:00Z (lo), IST midnight Jun11 = 2026-06-10T18:30:00Z (hi).
    const inRange1Date = new Date('2026-06-10T08:00:00.000Z');  // IST Jun10 13:30 — inside
    const inRange2Date = new Date('2026-06-10T15:00:00.000Z');  // IST Jun10 20:30 — inside
    const outOfRangeDate = new Date('2026-06-09T10:00:00.000Z'); // IST Jun9 15:30 — before window
    const voidedDate = new Date('2026-06-10T10:00:00.000Z');     // in-range but voided
    const pendingDate = new Date('2026-06-10T12:00:00.000Z');    // in-range but unapproved

    // 1. Valid: expense, cash, Rent category, amount 1000
    await Expense.create({
      restaurantId,
      type: 'expense',
      amount: 1000,
      paymentMode: 'cash',
      category: catRentId,
      occurredAt: inRange1Date,
      approval: { status: 'approved' },
      voided: { isVoided: false },
    });

    // 2. Valid: withdrawal, upi, Salary category, amount 500
    await Expense.create({
      restaurantId,
      type: 'withdrawal',
      amount: 500,
      paymentMode: 'upi',
      category: catSalaryId,
      occurredAt: inRange2Date,
      approval: { status: 'approved' },
      voided: { isVoided: false },
    });

    // 3. Out-of-range: approved, non-voided but before the window
    await Expense.create({
      restaurantId,
      type: 'expense',
      amount: 9999,
      paymentMode: 'cash',
      category: catRentId,
      occurredAt: outOfRangeDate,
      approval: { status: 'approved' },
      voided: { isVoided: false },
    });

    // 4. Voided in-range: should be excluded
    await Expense.create({
      restaurantId,
      type: 'expense',
      amount: 750,
      paymentMode: 'cash',
      category: catRentId,
      occurredAt: voidedDate,
      approval: { status: 'approved' },
      voided: { isVoided: true, reason: 'entered by mistake' },
    });

    // 5. Pending (unapproved) in-range: should be excluded
    await Expense.create({
      restaurantId,
      type: 'expense',
      amount: 300,
      paymentMode: 'card',
      category: catSalaryId,
      occurredAt: pendingDate,
      approval: { status: 'pending' },
      voided: { isVoided: false },
    });

    const res = mockRes();
    const req = mockReq({
      restaurantId,
      query: { from: '2026-06-10', to: '2026-06-10' },
    });

    await expensesSummary(req, res, (err) => { throw err; });

    assert.equal(res.statusCode, 200, 'status 200');

    // grand: only expense #1 (1000) + expense #2 (500) = 1500, count 2
    assert.equal(res.body.count, 2, 'grand count should be 2');
    assert.equal(res.body.total, 1500, 'grand total should be 1500');

    // byType: expense→1000, withdrawal→500
    assert.ok(res.body.byType.expense, 'byType.expense should exist');
    assert.equal(res.body.byType.expense.total, 1000, 'byType.expense.total');
    assert.equal(res.body.byType.expense.count, 1, 'byType.expense.count');
    assert.ok(res.body.byType.withdrawal, 'byType.withdrawal should exist');
    assert.equal(res.body.byType.withdrawal.total, 500, 'byType.withdrawal.total');

    // byMode: cash→1000, upi→500
    assert.ok(res.body.byMode.cash, 'byMode.cash should exist');
    assert.equal(res.body.byMode.cash.total, 1000, 'byMode.cash.total');
    assert.ok(res.body.byMode.upi, 'byMode.upi should exist');
    assert.equal(res.body.byMode.upi.total, 500, 'byMode.upi.total');

    // byCategory: two rows (Rent 1000, Salary 500)
    assert.equal(res.body.byCategory.length, 2, 'byCategory should have 2 rows');
    const byName = Object.fromEntries(res.body.byCategory.map((r) => [r.name, r]));
    assert.ok(byName['Rent'], 'Rent category should appear');
    assert.equal(byName['Rent'].total, 1000, 'Rent total');
    assert.ok(byName['Salary'], 'Salary category should appear');
    assert.equal(byName['Salary'].total, 500, 'Salary total');
  });

  it('returns zeros when no expenses fall in the queried range', async () => {
    // Only one expense, out of the query window
    await Expense.create({
      restaurantId,
      type: 'expense',
      amount: 200,
      paymentMode: 'cash',
      category: catRentId,
      occurredAt: new Date('2026-05-01T00:00:00.000Z'),
      approval: { status: 'approved' },
      voided: { isVoided: false },
    });

    const res = mockRes();
    await expensesSummary(
      mockReq({ restaurantId, query: { from: '2026-06-01', to: '2026-06-30' } }),
      res,
      (err) => { throw err; },
    );

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.count, 0);
    assert.equal(res.body.total, 0);
    assert.deepEqual(res.body.byType, {});
    assert.deepEqual(res.body.byMode, {});
    assert.deepEqual(res.body.byCategory, []);
  });

  it('returns 400 for a malformed from date', async () => {
    const res = mockRes();
    await expensesSummary(
      mockReq({ restaurantId, query: { from: 'not-a-date' } }),
      res,
      (err) => { throw err; },
    );
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /from date/i);
  });

  it('returns 400 for a malformed to date', async () => {
    const res = mockRes();
    await expensesSummary(
      mockReq({ restaurantId, query: { to: 'bad' } }),
      res,
      (err) => { throw err; },
    );
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /to date/i);
  });
});
