/**
 * expensesSummary — timezone + business-day-cutover test.
 *
 * Seeds a restaurant with Asia/Kolkata timezone and businessDayStart '05:00',
 * then verifies that expensesSummary correctly assigns expenses to their
 * *business* day (not their calendar day in UTC).
 *
 * IST = UTC+05:30
 *
 * Seeded expenses (all times shown as IST → UTC stored):
 *   A) 2026-06-10T20:00:00+05:30  → 2026-06-10T14:30:00Z  → business day Jun 10
 *   B) 2026-06-11T01:00:00+05:30  → 2026-06-10T19:30:00Z  → still Jun 10 (before 05:00 cutover)
 *   C) 2026-06-11T06:00:00+05:30  → 2026-06-11T00:30:00Z  → business day Jun 11
 *
 * Test cases:
 *   1) businessDayStart='05:00': query from='2026-06-10' to='2026-06-10'
 *      → expects A + B (count=2, total=200), excludes C
 *   2) businessDayStart='00:00': same query
 *      → calendar mode; B is 2026-06-10T19:30Z which is within calendar Jun-10 UTC midnight to midnight window
 *      wait — with 00:00 offset both UTC and IST windows differ.
 *      Let's think carefully:
 *      With '00:00' offset (=0min), dateRangeInTZ('2026-06-10','Asia/Kolkata') gives:
 *        lo = 2026-06-09T18:30:00Z (IST midnight Jun10 = UTC Jun9 18:30)
 *        hi = 2026-06-10T18:30:00Z (IST midnight Jun11 = UTC Jun10 18:30)
 *      A is at UTC 14:30 Jun10 → inside [18:30 Jun9, 18:30 Jun10) → YES
 *      B is at UTC 19:30 Jun10 → outside (>= 18:30 Jun10) → NO (excluded)
 *      C is at UTC 00:30 Jun11 → outside → NO
 *      So count=1, total=100 for the 00:00 case.
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 \
 *     src/controllers/expensesSummary.cutover.test.js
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

// IST = UTC+05:30. Convert an IST wall-clock to a UTC Date.
function fromIST(isoLikeIST) {
  // e.g. '2026-06-10T20:00:00' → subtract 5h30m = 19800s
  return new Date(new Date(isoLikeIST + 'Z').getTime() - (5 * 60 + 30) * 60000);
}

// -- suite -------------------------------------------------------------------

describe('expensesSummary — timezone + business-day-cutover', () => {
  let mongoServer;
  let Restaurant, Expense, ExpenseCategory, expensesSummary;
  let catId;

  // UTC equivalents of the three IST moments:
  // A: 2026-06-10T20:00 IST = 2026-06-10T14:30:00Z
  const dateA = fromIST('2026-06-10T20:00:00');
  // B: 2026-06-11T01:00 IST = 2026-06-10T19:30:00Z  (still business day Jun10 when cutover=05:00)
  const dateB = fromIST('2026-06-11T01:00:00');
  // C: 2026-06-11T06:00 IST = 2026-06-11T00:30:00Z  (business day Jun11)
  const dateC = fromIST('2026-06-11T06:00:00');

  before(async () => {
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
  });

  async function seedRestaurant(businessDayStart) {
    const r = await Restaurant.create({
      name: 'Cutover Cafe',
      slug: 'cutover-cafe-' + Date.now(),
      owner: {
        name: 'Owner',
        email: 'owner-' + Date.now() + '@test.com',
        phone: '9000000001',
        passwordHash: 'hash',
      },
      settings: {
        timezone: 'Asia/Kolkata',
        businessDayStart,
      },
    });
    const cat = await ExpenseCategory.create({
      restaurantId: r._id,
      name: 'Misc',
      kind: 'expense',
    });
    catId = cat._id;
    return r._id;
  }

  async function seedExpenses(restaurantId) {
    // Expense A: business day Jun10 (evening IST)
    await Expense.create({
      restaurantId,
      type: 'expense',
      amount: 100,
      paymentMode: 'cash',
      category: catId,
      occurredAt: dateA,
      approval: { status: 'approved' },
      voided: { isVoided: false },
    });
    // Expense B: calendar day Jun11 00:30 UTC but still business day Jun10 (01:00 IST, before 05:00 cutover)
    await Expense.create({
      restaurantId,
      type: 'expense',
      amount: 100,
      paymentMode: 'cash',
      category: catId,
      occurredAt: dateB,
      approval: { status: 'approved' },
      voided: { isVoided: false },
    });
    // Expense C: business day Jun11 (06:00 IST, after 05:00 cutover)
    await Expense.create({
      restaurantId,
      type: 'expense',
      amount: 100,
      paymentMode: 'cash',
      category: catId,
      occurredAt: dateC,
      approval: { status: 'approved' },
      voided: { isVoided: false },
    });
  }

  it('cutover=05:00: query Jun10 includes A+B (before cutover) but excludes C (after cutover)', async () => {
    const restaurantId = await seedRestaurant('05:00');
    await seedExpenses(restaurantId);

    const res = mockRes();
    await expensesSummary(
      mockReq({ restaurantId, query: { from: '2026-06-10', to: '2026-06-10' } }),
      res,
      (err) => { throw err; },
    );

    assert.equal(res.statusCode, 200, 'should return 200');
    assert.equal(res.body.count, 2, 'count should be 2 (A + B belong to business day Jun10)');
    assert.equal(res.body.total, 200, 'total should be 200 (A=100 + B=100)');
  });

  it('cutover=00:00 (calendar): query Jun10 includes only A (B is UTC Jun10 19:30 which is past IST midnight Jun10)', async () => {
    const restaurantId = await seedRestaurant('00:00');
    await seedExpenses(restaurantId);

    const res = mockRes();
    await expensesSummary(
      mockReq({ restaurantId, query: { from: '2026-06-10', to: '2026-06-10' } }),
      res,
      (err) => { throw err; },
    );

    assert.equal(res.statusCode, 200, 'should return 200');
    assert.equal(res.body.count, 1, 'count should be 1 (only A; B is past IST midnight so it is calendar Jun11)');
    assert.equal(res.body.total, 100, 'total should be 100 (only A)');
  });
});
