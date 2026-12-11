import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Staff, StaffAdjustment, Restaurant, ctrl, rid, staffId;

const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});
const next = (err) => { if (err) throw err; };

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Staff = (await import('../models/Staff.js')).default;
  StaffAdjustment = (await import('../models/StaffAdjustment.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
  ctrl = await import('./staffAdjustment.controller.js');
  // The lease is only exclusive once its unique index exists; without this
  // the concurrency tests below would pass for the wrong reason.
  await (await import('../models/LedgerLock.js')).default.init();
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([Staff.deleteMany({}), StaffAdjustment.deleteMany({}), Restaurant.deleteMany({})]);
  const r = await Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
  });
  rid = r._id.toString();
  const s = await Staff.create({
    restaurantId: rid, name: 'Ramesh', phone: '9876543210', passwordHash: 'x', role: 'kitchen',
  });
  staffId = s._id.toString();
});

const as = (role, body) => ({
  params: { restaurantId: rid },
  user: { id: rid, role, restaurantId: rid, name: role === 'owner' ? 'Owner' : 'Mgr' },
  body,
  query: {},
});
const validBody = (over = {}) => ({ staffId, kind: 'advance', amount: 5000, paymentMode: 'cash', ...over });

describe('recordAdjustment', () => {
  test("an owner's own row is approved on arrival", async () => {
    const res = mockRes();
    await ctrl.recordAdjustment(as('owner', validBody()), res, next);
    assert.equal(res.statusCode, 200);
    const doc = await StaffAdjustment.findOne({ staffId }).lean();
    assert.equal(doc.approval.status, 'approved');
    assert.ok(doc.approval.at, 'approval is stamped');
  });

  test("a manager's row lands pending", async () => {
    const res = mockRes();
    await ctrl.recordAdjustment(as('manager', validBody()), res, next);
    assert.equal(res.statusCode, 200);
    assert.equal((await StaffAdjustment.findOne({ staffId }).lean()).approval.status, 'pending');
  });

  test('records who entered it', async () => {
    await ctrl.recordAdjustment(as('manager', validBody()), mockRes(), next);
    const doc = await StaffAdjustment.findOne({ staffId }).lean();
    assert.equal(doc.recordedBy.role, 'manager');
  });

  test('refuses a negative amount', async () => {
    const res = mockRes();
    await ctrl.recordAdjustment(as('owner', validBody({ amount: -100 })), res, next);
    assert.equal(res.statusCode, 400);
    assert.equal(await StaffAdjustment.countDocuments({}), 0);
  });

  test('refuses an unknown kind', async () => {
    const res = mockRes();
    await ctrl.recordAdjustment(as('owner', validBody({ kind: 'bonus' })), res, next);
    assert.equal(res.statusCode, 400);
  });

  // The schema accepts `payroll` because the pay run has to write it. Nobody
  // should be able to type it in: a hand-entered one is a wage deduction that
  // never happened, and an owner is exactly who could get away with it.
  test('refuses a hand-recorded payroll mode, even from the owner', async () => {
    const res = mockRes();
    await ctrl.recordAdjustment(as('owner', validBody({ paymentMode: 'payroll' })), res, next);
    assert.equal(res.statusCode, 400);
    assert.equal(await StaffAdjustment.countDocuments({}), 0);
  });

  test('refuses a staffId from another restaurant', async () => {
    const other = await Restaurant.create({
      name: 'Other', owner: { name: 'X', email: `x${Date.now()}@x.com`, phone: '8', passwordHash: 'x' },
    });
    const stranger = await Staff.create({
      restaurantId: other._id, name: 'Stranger', phone: '9222222222', passwordHash: 'x', role: 'cashier',
    });
    const res = mockRes();
    await ctrl.recordAdjustment(as('owner', validBody({ staffId: stranger._id.toString() })), res, next);
    assert.equal(res.statusCode, 404);
    assert.equal(await StaffAdjustment.countDocuments({}), 0);
  });

  // Over-recovery is refused here rather than clamped silently: a repayment
  // bigger than the debt is a data-entry error, and swallowing it would hide it.
  test('refuses a repayment larger than the outstanding balance', async () => {
    await ctrl.recordAdjustment(as('owner', validBody({ amount: 1000 })), mockRes(), next);
    const res = mockRes();
    await ctrl.recordAdjustment(as('owner', validBody({ kind: 'repayment', amount: 4000 })), res, next);
    assert.equal(res.statusCode, 400);
    assert.equal(await StaffAdjustment.countDocuments({ kind: 'repayment' }), 0);
  });

  test('allows a repayment equal to the outstanding balance', async () => {
    await ctrl.recordAdjustment(as('owner', validBody({ amount: 1000 })), mockRes(), next);
    const res = mockRes();
    await ctrl.recordAdjustment(as('owner', validBody({ kind: 'repayment', amount: 1000 })), res, next);
    assert.equal(res.statusCode, 200);
  });
});

describe('listAdjustments', () => {
  test('returns rows and a per-person balance summary', async () => {
    await ctrl.recordAdjustment(as('owner', validBody({ amount: 5000 })), mockRes(), next);
    await ctrl.recordAdjustment(as('owner', validBody({ kind: 'incentive', amount: 1500 })), mockRes(), next);
    const res = mockRes();
    await ctrl.listAdjustments(as('owner'), res, next);
    assert.equal(res.body.rows.length, 2);
    const bal = res.body.balances.find((b) => String(b.staffId) === staffId);
    assert.equal(bal.advanceOutstanding, 5000);
    assert.equal(bal.incentiveOwed, 1500);
    assert.equal(bal.name, 'Ramesh', 'the screen needs a name, not just an id');
  });

  test('a pending row appears in rows but not in the balance', async () => {
    await ctrl.recordAdjustment(as('manager', validBody({ amount: 5000 })), mockRes(), next);
    const res = mockRes();
    await ctrl.listAdjustments(as('owner'), res, next);
    assert.equal(res.body.rows.length, 1);
    const bal = res.body.balances.find((b) => String(b.staffId) === staffId);
    assert.equal(bal ? bal.advanceOutstanding : 0, 0);
  });
});

/**
 * The other door into the same race, and the one the C1 spec's preconditions
 * do not mention: an OWNER's row is written `approved` on arrival, so
 * recordAdjustment performs the very same read-verify-write that the approval
 * path does -- balance check, then create. No approval endpoint is involved.
 */
describe('concurrent owner-recorded repayments', () => {
  test('two repayments recorded concurrently cannot both land', async () => {
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'advance', amount: 1000, paymentMode: 'cash',
      approval: { status: 'approved' },
    });

    const a = mockRes();
    const b = mockRes();
    await Promise.all([
      ctrl.recordAdjustment(as('owner', validBody({ kind: 'repayment', amount: 800 })), a, next),
      ctrl.recordAdjustment(as('owner', validBody({ kind: 'repayment', amount: 800 })), b, next),
    ]);

    const landed = await StaffAdjustment.find({ staffId, kind: 'repayment' }).lean();
    assert.equal(landed.length, 1, 'both repayments were recorded -- the person is over-recovered');
    assert.deepEqual(
      [a.statusCode, b.statusCode].sort(), [200, 400],
      'exactly one is recorded; the other is refused, not 500'
    );
  });
});
