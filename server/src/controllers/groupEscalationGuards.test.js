// Two escalation paths found by the final review, both reproduced before fixing.
//
// 1. A branch grant naming a PLATFORM role. enterBranch signs the branch token
//    with `scope.role` verbatim, and authenticate treats 'root'/'superadmin'/
//    'support'/'sales' as platform staff — skipping the session-revoked check
//    entirely and, for 'root', bypassing every permission gate on
//    /api/v1/superadmin/*. Mongoose skips validators on findOneAndUpdate by
//    default, so the schema enum did not stop it.
//
// 2. Case. Express routes case-insensitively; the permission middlewares
//    compared paths case-sensitively and failed OPEN on a miss.

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import GroupMember, { BRANCH_GRANT_ROLES } from '../models/GroupMember.js';
import { buildMemberPayload, updateMember } from './groupAdmin.controller.js';
import { scopedPath, enforceModulePermissions } from '../middleware/modulePermissions.middleware.js';
import { enforceGroupPermissions } from '../middleware/groupPermissions.middleware.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }

const PLATFORM_ROLES = ['root', 'superadmin', 'support', 'sales'];

describe('a branch grant can never name a platform role', () => {
  test('the whitelist has no platform role in it', () => {
    for (const r of PLATFORM_ROLES) {
      assert.equal(BRANCH_GRANT_ROLES.includes(r), false, `${r} must not be grantable in a branch`);
    }
  });

  test('buildMemberPayload downgrades anything unrecognised to custom', () => {
    for (const r of [...PLATFORM_ROLES, 'wizard', '', null]) {
      const p = buildMemberPayload({ branches: [{ restaurantId: '64ab00000000000000000001', role: r }] }, 'g1');
      assert.equal(p.branches[0].role, 'custom', `role ${JSON.stringify(r)} survived as-is`);
    }
  });

  test('PATCH cannot store one either', async () => {
    const gid = new mongoose.Types.ObjectId();
    const rid = new mongoose.Types.ObjectId();
    const m = await GroupMember.create({
      groupId: gid, email: 'puppet@x.com', passwordHash: 'h',
      branches: [{ restaurantId: rid, role: 'custom', permissions: [], access: 'full' }],
    });
    await updateMember({
      params: { id: String(gid), mid: String(m._id) },
      body: { branches: [{ restaurantId: String(rid), role: 'root', access: 'full', permissions: [] }] },
    }, mkRes(), () => {});
    const after = await GroupMember.findById(m._id).lean();
    assert.equal(after.branches[0].role, 'custom', 'a platform role reached the database');
  });
});

describe('permission gates are case-insensitive, because Express routing is', () => {
  test('scopedPath still resolves an upper-cased mount', () => {
    assert.equal(scopedPath('/api/v1/RESTAURANTS/r1/expenses'), '/r1/expenses');
    assert.equal(scopedPath('/API/V1/restaurants/r1/expenses'), '/r1/expenses');
  });

  test('#28 ticks bite whatever the casing', () => {
    // Live in production before this fix: a cashier restricted to `orders`
    // reached /expenses by upper-casing one segment.
    const cashier = { role: 'cashier', restaurantId: 'r1', modulePerms: ['orders'] };
    const run = (url) => { let p = false; enforceModulePermissions({ user: cashier, originalUrl: url, method: 'GET' },
      mkRes(), () => { p = true; }); return p; };
    for (const url of [
      '/api/v1/restaurants/r1/expenses',
      '/api/v1/RESTAURANTS/r1/expenses',
      '/API/V1/restaurants/r1/EXPENSES',
    ]) assert.equal(run(url), false, `${url} escaped the tick layer`);
    assert.equal(run('/api/v1/restaurants/r1/orders'), true, 'what they DO hold must still work');
  });

  test('chain ticks bite whatever the casing', () => {
    const rnd = { role: 'group_member', groupId: 'g1', groupPerms: ['overview', 'reports:sales'] };
    const run = (url) => { let p = false; enforceGroupPermissions({ user: rnd, originalUrl: url, method: 'GET' },
      mkRes(), () => { p = true; }); return p; };
    for (const url of [
      '/api/v1/group/finance/pnl',
      '/api/v1/GROUP/FINANCE/PNL',
      '/API/V1/group/finance/pnl',
    ]) assert.equal(run(url), false, `${url} handed over the chain P&L`);
    assert.equal(run('/api/v1/group/reports/sales'), true, 'what they DO hold must still work');
  });
});
