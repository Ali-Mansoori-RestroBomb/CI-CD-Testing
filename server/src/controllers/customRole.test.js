// Owner-built role presets (#28), against a real DB.
//
// "Either select from predefined roles, or create a role yourself."

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, CustomRole, Staff, Session, Restaurant, ctrl, staffCtrl, rid, ownerId;

const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  CustomRole = (await import('../models/CustomRole.js')).default;
  Staff = (await import('../models/Staff.js')).default;
  Session = (await import('../models/Session.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
  ctrl = await import('./customRole.controller.js');
  staffCtrl = await import('./staff.controller.js');
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([
    CustomRole.deleteMany({}), Staff.deleteMany({}), Session.deleteMany({}), Restaurant.deleteMany({}),
  ]);
  const r = await Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
  });
  rid = r._id.toString();
  ownerId = r._id.toString();
});

const req = (body, params = {}, role = 'owner') => ({
  user: { id: ownerId, role, restaurantId: rid },
  params: { restaurantId: rid, ...params },
  body,
});

const mkRole = (over = {}) => CustomRole.create({
  restaurantId: rid, name: 'Floor Captain', baseRole: 'supervisor',
  permissions: ['orders', 'menu:view'], ...over,
});

describe('creating a preset', () => {
  test('stores the name, base role and permissions', async () => {
    const res = mockRes();
    await ctrl.createCustomRole(req({
      name: 'Floor Captain', baseRole: 'supervisor', permissions: ['orders', 'menu:view'],
    }), res, (e) => { throw e; });

    assert.equal(res.statusCode, 201);
    assert.equal(res.body.name, 'Floor Captain');
    assert.equal(res.body.baseRole, 'supervisor');
    assert.deepEqual(res.body.permissions, ['orders', 'menu:view']);
  });

  test('requires a base role — permissions alone grant nothing', async () => {
    // Permissions only ever RESTRICT, so a preset with no role underneath would
    // silently do nothing at all.
    const res = mockRes();
    await ctrl.createCustomRole(req({ name: 'Ghost', permissions: ['orders'] }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  test('refuses a duplicate name — two identical entries in the picker', async () => {
    await mkRole();
    const res = mockRes();
    await ctrl.createCustomRole(req({ name: 'Floor Captain', baseRole: 'cashier' }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 409);
  });

  test('refuses a blank name', async () => {
    const res = mockRes();
    await ctrl.createCustomRole(req({ name: '   ', baseRole: 'cashier' }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  test('drops permission keys that are not real', async () => {
    const res = mockRes();
    await ctrl.createCustomRole(req({
      name: 'Odd', baseRole: 'cashier', permissions: ['orders', 'made-up'],
    }), res, (e) => { throw e; });
    assert.deepEqual(res.body.permissions, ['orders']);
  });
});

describe('assigning a preset to a member', () => {
  test('takes the base role from the preset', async () => {
    const role = await mkRole();
    const res = mockRes();
    await staffCtrl.create(req({
      email: 'hire@x.com', password: 'password123', customRoleId: role._id.toString(),
    }), res, (e) => { throw e; });

    assert.equal(res.statusCode, 201);
    assert.equal(res.body.role, 'supervisor');
    assert.equal(String(res.body.customRoleId), String(role._id));
  });

  test('a MANAGER cannot use a preset built on the manager role', async () => {
    // Otherwise the preset picker becomes a way to mint peers.
    const role = await mkRole({ name: 'Deputy', baseRole: 'manager' });
    const res = mockRes();
    await staffCtrl.create(
      req({ email: 'x@x.com', password: 'password123', customRoleId: role._id.toString() }, {}, 'manager'),
      res, (e) => { throw e; }
    );
    assert.equal(res.statusCode, 403);
  });

  test('rejects a preset from another restaurant', async () => {
    const other = await Restaurant.create({
      name: 'Other', owner: { name: 'X', email: `x${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    });
    const foreign = await CustomRole.create({
      restaurantId: other._id, name: 'Theirs', baseRole: 'cashier', permissions: ['orders'],
    });
    const res = mockRes();
    await staffCtrl.create(req({
      email: 'y@x.com', password: 'password123', customRoleId: foreign._id.toString(),
    }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  test('switching a member onto a preset clears their personal override', async () => {
    // A preset and a per-member override would otherwise fight silently.
    const role = await mkRole();
    const s = await Staff.create({
      restaurantId: rid, email: 'z@x.com', passwordHash: 'x', role: 'cashier',
      permissions: ['inventory'],
    });
    await staffCtrl.updateStaff(
      req({ customRoleId: role._id.toString() }, { staffId: s._id.toString() }),
      mockRes(), (e) => { throw e; }
    );
    const after = await Staff.findById(s._id).lean();
    assert.equal(String(after.customRoleId), String(role._id));
    assert.equal(after.permissions, undefined);
    assert.equal(after.role, 'supervisor');
  });
});

describe('editing a preset ripples to everyone on it', () => {
  test('changing permissions signs those members out', async () => {
    // A link, not a copy: editing the role must reach the people on it.
    const role = await mkRole();
    const s = await Staff.create({
      restaurantId: rid, email: 'a@x.com', passwordHash: 'x', role: 'supervisor', customRoleId: role._id,
    });
    await Session.create({ userId: s._id, userModel: 'Staff', restaurantId: rid, tokenHash: `t${Date.now()}` });

    const res = mockRes();
    await ctrl.updateCustomRole(req({ permissions: ['orders'] }, { roleId: role._id.toString() }),
      res, (e) => { throw e; });

    assert.equal(res.body.signedOut, 1);
    assert.equal((await Session.findOne({ userId: s._id }).lean()).isRevoked, true);
  });

  test('changing the base role updates the members carrying it', async () => {
    // The role rides in the JWT, so it lives on the member record too.
    const role = await mkRole();
    const s = await Staff.create({
      restaurantId: rid, email: 'b@x.com', passwordHash: 'x', role: 'supervisor', customRoleId: role._id,
    });
    await ctrl.updateCustomRole(req({ baseRole: 'cashier' }, { roleId: role._id.toString() }),
      mockRes(), (e) => { throw e; });

    assert.equal((await Staff.findById(s._id).lean()).role, 'cashier');
  });

  test('a rename alone does not sign anyone out', async () => {
    const role = await mkRole();
    const s = await Staff.create({
      restaurantId: rid, email: 'c@x.com', passwordHash: 'x', role: 'supervisor', customRoleId: role._id,
    });
    await Session.create({ userId: s._id, userModel: 'Staff', restaurantId: rid, tokenHash: `u${Date.now()}` });

    await ctrl.updateCustomRole(req({ name: 'Floor Lead' }, { roleId: role._id.toString() }),
      mockRes(), (e) => { throw e; });

    assert.equal((await Session.findOne({ userId: s._id }).lean()).isRevoked, false);
  });
});

describe('deleting a preset', () => {
  test('REFUSES while members are on it', async () => {
    // Deleting silently would drop them to their bare base role — a quiet
    // WIDENING of access, the one direction this must never move by accident.
    const role = await mkRole();
    await Staff.create({
      restaurantId: rid, email: 'd@x.com', passwordHash: 'x', role: 'supervisor', customRoleId: role._id,
    });
    const res = mockRes();
    await ctrl.deleteCustomRole(req({}, { roleId: role._id.toString() }), res, (e) => { throw e; });

    assert.equal(res.statusCode, 409);
    assert.equal(res.body.memberCount, 1);
    assert.ok(await CustomRole.findById(role._id));
  });

  test('deletes an unused preset', async () => {
    const role = await mkRole();
    const res = mockRes();
    await ctrl.deleteCustomRole(req({}, { roleId: role._id.toString() }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 200);
    assert.equal(await CustomRole.findById(role._id), null);
  });
});

describe('listing', () => {
  test('reports how many members each preset covers', async () => {
    const role = await mkRole();
    await Staff.create({
      restaurantId: rid, email: 'e@x.com', passwordHash: 'x', role: 'supervisor', customRoleId: role._id,
    });
    const res = mockRes();
    await ctrl.listCustomRoles(req({}), res, (e) => { throw e; });
    assert.equal(res.body[0].memberCount, 1);
  });

  test('never leaks another restaurant\'s presets', async () => {
    const other = await Restaurant.create({
      name: 'Other', owner: { name: 'X', email: `x2${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    });
    await CustomRole.create({ restaurantId: other._id, name: 'Theirs', baseRole: 'cashier' });
    await mkRole();

    const res = mockRes();
    await ctrl.listCustomRoles(req({}), res, (e) => { throw e; });
    assert.equal(res.body.length, 1);
    assert.equal(res.body[0].name, 'Floor Captain');
  });
});


describe('a role built from scratch', () => {
  test('is accepted with no built-in role beneath it', async () => {
    const res = mockRes();
    await ctrl.createCustomRole(req({
      name: 'Counter Only', baseRole: 'custom', permissions: ['orders'],
    }), res, (e) => { throw e; });

    assert.equal(res.statusCode, 201);
    assert.equal(res.body.baseRole, 'custom');
  });

  test('is REFUSED with no areas — it would grant nothing at all', async () => {
    // A from-scratch role is an allow-list; an empty one is a member who can
    // sign in and do nothing, which is never what the owner meant.
    const res = mockRes();
    await ctrl.createCustomRole(req({ name: 'Empty', baseRole: 'custom', permissions: [] }),
      res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  test('a member on it carries the custom role, not a built-in one', async () => {
    const role = await CustomRole.create({
      restaurantId: rid, name: 'Counter Only', baseRole: 'custom', permissions: ['orders'],
    });
    const res = mockRes();
    await staffCtrl.create(req({
      email: 'scratch@x.com', password: 'password123', customRoleId: role._id.toString(),
    }), res, (e) => { throw e; });

    assert.equal(res.statusCode, 201);
    assert.equal(res.body.role, 'custom');
  });

  test('a MANAGER may assign one — it inherits nothing, so no peer is minted', async () => {
    const role = await CustomRole.create({
      restaurantId: rid, name: 'Scratch', baseRole: 'custom', permissions: ['orders'],
    });
    const res = mockRes();
    await staffCtrl.create(
      req({ email: 'm@x.com', password: 'password123', customRoleId: role._id.toString() }, {}, 'manager'),
      res, (e) => { throw e; }
    );
    assert.equal(res.statusCode, 201);
  });
});
