// Granular per-staff access (#28), against a real DB.
//
// "An owner creates an ID for a new hire and manually ticks 'Orders' and
// 'KOT view' access while leaving 'Inventory' and 'Reports' unchecked."

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Staff, Session, Restaurant, ctrl, rid, ownerId;

const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Staff = (await import('../models/Staff.js')).default;
  Session = (await import('../models/Session.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
  ctrl = await import('./staff.controller.js');
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([Staff.deleteMany({}), Session.deleteMany({}), Restaurant.deleteMany({})]);
  const r = await Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
  });
  rid = r._id.toString();
  ownerId = r._id.toString();
});

const req = (body, params = {}) => ({
  user: { id: ownerId, role: 'owner', restaurantId: rid },
  params: { restaurantId: rid, ...params },
  body,
});

const mkStaff = (permissions) => Staff.create({
  restaurantId: rid, email: `s${Math.random()}@x.com`, passwordHash: 'x',
  role: 'supervisor', permissions,
});

describe('creating a member with ticks', () => {
  test('stores only real module keys', async () => {
    const res = mockRes();
    await ctrl.create(req({
      email: 'hire@x.com', password: 'password123', role: 'supervisor',
      permissions: ['orders', 'menu', 'not-a-module'],
    }), res, (e) => { throw e; });

    assert.equal(res.statusCode, 201);
    assert.deepEqual(res.body.permissions, ['orders', 'menu']);
  });

  test('a member created with NO ticks keeps full role access', async () => {
    // The safety property: existing behaviour unless an owner opts in.
    const res = mockRes();
    await ctrl.create(req({ email: 'h2@x.com', password: 'password123', role: 'supervisor' }),
      res, (e) => { throw e; });
    assert.equal(res.body.permissions, undefined);
  });
});

describe('editing a member\'s ticks', () => {
  test('narrows access to the ticked modules', async () => {
    const s = await mkStaff(undefined);
    const res = mockRes();
    await ctrl.updatePermissions(req({ permissions: ['orders'] }, { staffId: s._id.toString() }),
      res, (e) => { throw e; });

    assert.deepEqual((await Staff.findById(s._id).lean()).permissions, ['orders']);
  });

  test('REVOKES existing sessions, so the narrowing bites immediately', async () => {
    // Without this the removed module stays reachable until the token expires —
    // exactly when it matters least.
    const s = await mkStaff(undefined);
    await Session.create({
      userId: s._id, userModel: 'Staff', restaurantId: rid, tokenHash: `h${Date.now()}`,
    });

    await ctrl.updatePermissions(req({ permissions: ['orders'] }, { staffId: s._id.toString() }),
      mockRes(), (e) => { throw e; });

    const sess = await Session.findOne({ userId: s._id }).lean();
    assert.equal(sess.isRevoked, true);
  });

  test('null restores full role access', async () => {
    const s = await mkStaff(['orders']);
    await ctrl.updatePermissions(req({ permissions: null }, { staffId: s._id.toString() }),
      mockRes(), (e) => { throw e; });
    assert.equal((await Staff.findById(s._id).lean()).permissions, undefined);
  });

  test('an all-invalid list restores full access rather than locking the member out', async () => {
    const s = await mkStaff(['orders']);
    await ctrl.updatePermissions(req({ permissions: ['garbage'] }, { staffId: s._id.toString() }),
      mockRes(), (e) => { throw e; });
    assert.equal((await Staff.findById(s._id).lean()).permissions, undefined);
  });

  test('refuses a non-array', async () => {
    const s = await mkStaff(undefined);
    const res = mockRes();
    await ctrl.updatePermissions(req({ permissions: 'orders' }, { staffId: s._id.toString() }),
      res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  test('404s on a member of another restaurant', async () => {
    // Cross-tenant guard: the staffId alone must never be enough.
    const other = await Restaurant.create({
      name: 'Other', owner: { name: 'X', email: `x${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    });
    const foreign = await Staff.create({
      restaurantId: other._id, email: 'f@x.com', passwordHash: 'x', role: 'supervisor',
    });
    const res = mockRes();
    await ctrl.updatePermissions(req({ permissions: ['orders'] }, { staffId: foreign._id.toString() }),
      res, (e) => { throw e; });

    assert.equal(res.statusCode, 404);
    assert.equal((await Staff.findById(foreign._id).lean()).permissions, undefined);
  });
});


describe('editing a member', () => {
  test('renames without touching anything else', async () => {
    const s = await mkStaff(undefined);
    await ctrl.updateStaff(req({ name: 'Meena Nair' }, { staffId: s._id.toString() }),
      mockRes(), (e) => { throw e; });
    const after = await Staff.findById(s._id).lean();
    assert.equal(after.name, 'Meena Nair');
    assert.equal(after.role, 'supervisor');
  });

  test('changes the role and REVOKES sessions', async () => {
    // The role is baked into the JWT — without revocation a demoted member
    // keeps their old powers until the token expires.
    const s = await mkStaff(undefined);
    await Session.create({ userId: s._id, userModel: 'Staff', restaurantId: rid, tokenHash: `r${Date.now()}` });

    await ctrl.updateStaff(req({ role: 'cashier' }, { staffId: s._id.toString() }),
      mockRes(), (e) => { throw e; });

    assert.equal((await Staff.findById(s._id).lean()).role, 'cashier');
    assert.equal((await Session.findOne({ userId: s._id }).lean()).isRevoked, true);
  });

  test('a password reset revokes sessions too', async () => {
    const s = await mkStaff(undefined);
    const before = (await Staff.findById(s._id).lean()).passwordHash;
    await Session.create({ userId: s._id, userModel: 'Staff', restaurantId: rid, tokenHash: `p${Date.now()}` });

    await ctrl.updateStaff(req({ password: 'newpassword123' }, { staffId: s._id.toString() }),
      mockRes(), (e) => { throw e; });

    assert.notEqual((await Staff.findById(s._id).lean()).passwordHash, before);
    assert.equal((await Session.findOne({ userId: s._id }).lean()).isRevoked, true);
  });

  test('refuses a short password rather than storing a weak one', async () => {
    const s = await mkStaff(undefined);
    const res = mockRes();
    await ctrl.updateStaff(req({ password: 'short' }, { staffId: s._id.toString() }),
      res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  test('a MANAGER cannot promote someone to manager', async () => {
    // Otherwise a manager mints peers by editing rather than creating.
    const s = await mkStaff(undefined);
    const res = mockRes();
    await ctrl.updateStaff(
      { user: { id: 'x', role: 'manager', restaurantId: rid }, params: { restaurantId: rid, staffId: s._id.toString() }, body: { role: 'manager' } },
      res, (e) => { throw e; }
    );
    assert.equal(res.statusCode, 403);
    assert.equal((await Staff.findById(s._id).lean()).role, 'supervisor');
  });

  test('a rename does NOT revoke sessions — no need to sign anyone out', async () => {
    const s = await mkStaff(undefined);
    await Session.create({ userId: s._id, userModel: 'Staff', restaurantId: rid, tokenHash: `n${Date.now()}` });
    await ctrl.updateStaff(req({ name: 'New Name' }, { staffId: s._id.toString() }),
      mockRes(), (e) => { throw e; });
    assert.equal((await Session.findOne({ userId: s._id }).lean()).isRevoked, false);
  });

  test('404s on a member of another restaurant', async () => {
    const other = await Restaurant.create({
      name: 'Other', owner: { name: 'X', email: `x2${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    });
    const foreign = await Staff.create({
      restaurantId: other._id, email: `f2${Date.now()}@x.com`, passwordHash: 'x', role: 'supervisor',
    });
    const res = mockRes();
    await ctrl.updateStaff(req({ name: 'Hacked' }, { staffId: foreign._id.toString() }),
      res, (e) => { throw e; });
    assert.equal(res.statusCode, 404);
  });
});
