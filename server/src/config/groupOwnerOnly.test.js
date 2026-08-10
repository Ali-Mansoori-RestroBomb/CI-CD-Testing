// Member management is the one chain power that must not be delegable. If a
// tick could open it, a CFO holding that tick could create a second account on
// the CEO preset and sign in as them. These tests assert the negative directly
// rather than trusting that no preset happens to grant it.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  canAccessGroupPath,
  groupModuleForPath,
  sanitizeGroupPermissions,
  ALL_GROUP_PERMISSION_KEYS,
  OWNER_ONLY_MODULE,
} from './groupModules.js';

const MEMBER_PATHS = [
  ['/group/members', 'GET'],
  ['/group/members', 'POST'],
  ['/group/members/64ab00000000000000000001', 'PATCH'],
  ['/group/members/64ab00000000000000000001', 'DELETE'],
  ['/group/members/64ab00000000000000000001/reactivate', 'POST'],
  ['/group/members/64ab00000000000000000001/reset-password', 'POST'],
  ['/group/members/meta', 'GET'],
];

describe('owner-only paths', () => {
  test('no tick list opens them — not even every key at once', () => {
    for (const [path, method] of MEMBER_PATHS) {
      assert.equal(
        canAccessGroupPath(ALL_GROUP_PERMISSION_KEYS, path, method),
        false,
        `${method} ${path} was opened by holding every permission key`
      );
    }
  });

  test('the sentinel is mapped, so the drift guard sees these routes', () => {
    for (const [path] of MEMBER_PATHS) {
      assert.equal(groupModuleForPath(path), OWNER_ONLY_MODULE, path);
    }
  });

  test('the sentinel can never be stored as a permission', () => {
    assert.equal(ALL_GROUP_PERMISSION_KEYS.includes(OWNER_ONLY_MODULE), false);
    assert.equal(sanitizeGroupPermissions([OWNER_ONLY_MODULE]), undefined);
    assert.equal(sanitizeGroupPermissions([`${OWNER_ONLY_MODULE}:view`]), undefined);
  });

  test('the rest of the console is unaffected', () => {
    assert.equal(canAccessGroupPath(['finance'], '/group/finance/pnl', 'GET'), true);
    assert.equal(canAccessGroupPath(['overview'], '/group/summary', 'GET'), true);
  });
});

import { requireChainOwner } from '../middleware/groupPermissions.middleware.js';

const runGate = (user) => {
  let passed = false;
  const res = { code: null, status(c) { this.code = c; return this; }, json() { return this; } };
  requireChainOwner({ user }, res, () => { passed = true; });
  return { passed, code: res.code };
};

describe('requireChainOwner', () => {
  test('the chain owner passes', () => {
    assert.equal(runGate({ role: 'group_owner', groupId: 'g1' }).passed, true);
  });

  test('a console-session executive is refused', () => {
    const r = runGate({ role: 'group_member', groupId: 'g1', groupPerms: ['overview', 'finance'] });
    assert.equal(r.passed, false);
    assert.equal(r.code, 403);
  });

  test('an executive INSIDE a branch is refused', () => {
    // Their role is now 'custom' (or 'owner' for a CEO), not 'group_member' —
    // a role-only check would wave this straight through.
    assert.equal(runGate({ role: 'custom', groupId: 'g1', groupMemberId: 'm1', actingAs: 'group' }).passed, false);
    assert.equal(runGate({ role: 'owner', groupId: 'g1', groupMemberId: 'm1', actingAs: 'group' }).passed, false);
  });

  test('a non-chain identity is refused', () => {
    assert.equal(runGate({ role: 'owner', restaurantId: 'r1' }).passed, false);
    assert.equal(runGate(undefined).passed, false);
  });
});
