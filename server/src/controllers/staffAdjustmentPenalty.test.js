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

const owner = (id, body = {}) => ({
  params: { restaurantId: rid, id },
  user: { id: rid, role: 'owner', restaurantId: rid, name: 'Owner' },
  body,
});
const mk = (over = {}) => StaffAdjustment.create({
  restaurantId: rid, staffId, kind: 'penalty', amount: 50, paymentMode: 'payroll',
  approval: { status: 'approved' }, ...over,
});

describe('penalty kind', () => {
  test('recordAdjustment refuses kind penalty', async () => {
    const res = mockRes();
    await ctrl.recordAdjustment(owner(undefined, { kind: 'penalty', amount: 50, paymentMode: 'cash', staffId }), res, next);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /system/i);
  });

  test('mark-settled sets settledAt on an approved penalty', async () => {
    const doc = await mk();
    const res = mockRes();
    await ctrl.markPenaltySettled(owner(doc._id.toString()), res, next);
    assert.equal(res.statusCode, 200);
    assert.ok(res.body.settledAt);
    assert.ok((await StaffAdjustment.findById(doc._id)).settledAt);
  });

  test('mark-settled is 409 on an already-settled row', async () => {
    const doc = await mk({ settledAt: new Date() });
    const res = mockRes();
    await ctrl.markPenaltySettled(owner(doc._id.toString()), res, next);
    assert.equal(res.statusCode, 409);
  });

  test('mark-settled is 409 on an incentive', async () => {
    const doc = await mk({ kind: 'incentive', paymentMode: 'cash' });
    const res = mockRes();
    await ctrl.markPenaltySettled(owner(doc._id.toString()), res, next);
    assert.equal(res.statusCode, 409);
    assert.equal((await StaffAdjustment.findById(doc._id)).settledAt, null);
  });

  test('mark-settled is 404 for a missing row', async () => {
    const res = mockRes();
    await ctrl.markPenaltySettled(owner(new mongoose.Types.ObjectId().toString()), res, next);
    assert.equal(res.statusCode, 404);
  });

  test('listAdjustments lists a person who owes ONLY a penalty in balances', async () => {
    await mk();
    const res = mockRes();
    await ctrl.listAdjustments({ ...owner(undefined), query: {} }, res, next);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.balances.length, 1);
    assert.equal(res.body.balances[0].penaltyOwed, 50);
    assert.equal(res.body.balances[0].advanceOutstanding, 0);
  });
});

describe('ops-case rows', () => {
  test('voidAdjustment refuses a row that came from an Ops case', async () => {
    const doc = await mk({ paymentMode: 'cash', opsCaseId: new mongoose.Types.ObjectId() });
    const res = mockRes();
    await ctrl.voidAdjustment(owner(doc._id.toString(), { reason: 'oops' }), res, next);
    assert.equal(res.statusCode, 409);
    assert.match(res.body.error, /reverse the case/i);
    assert.equal((await StaffAdjustment.findById(doc._id)).voided.isVoided, false);
  });
});
