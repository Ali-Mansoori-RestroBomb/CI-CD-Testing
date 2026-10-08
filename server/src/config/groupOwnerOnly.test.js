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

  test('ISOLATION: even if the sentinel became tickable, the short-circuit refuses', () => {
    // The two protections are redundant by design — remove the OWNER_ONLY
    // short-circuit and the sentinel still fails closed, because it is not a
    // real module key. That redundancy is deliberate, but it means the tests
    // above stay green if the short-circuit is deleted, so none of them
    // actually pins it. This one does: it feeds the sentinel in AS a tick, so
    // the only thing that can still produce `false` is the short-circuit.
    assert.equal(canAccessGroupPath([OWNER_ONLY_MODULE], '/group/members', 'GET'), false);
    assert.equal(canAccessGroupPath([OWNER_ONLY_MODULE, `${OWNER_ONLY_MODULE}:view`], '/group/members', 'POST'), false);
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
  test('an owner console token passes', () => {
    assert.equal(runGate({ role: 'group_owner', groupId: 'g1', chainTier: 'owner' }).passed, true);
  });

  test('an owner inside a branch passes, even though it carries groupMemberId', () => {
    assert.equal(runGate({
      role: 'owner', groupId: 'g1', actingAs: 'group', restaurantId: 'r1', groupMemberId: 'o1', chainTier: 'owner',
    }).passed, true);
  });

  test('a pre-deploy owner token with no chainTier is refused', () => {
    const r = runGate({ role: 'group_owner', groupId: 'g1' });
    assert.equal(r.passed, false);
    assert.equal(r.code, 403);
    assert.equal(runGate({ role: 'owner', groupId: 'g1', actingAs: 'group', restaurantId: 'r1' }).passed, false);
  });

  test('a console-session executive is refused', () => {
    const r = runGate({ role: 'group_member', groupId: 'g1', chainTier: 'member', groupPerms: ['overview', 'finance'] });
    assert.equal(r.passed, false);
    assert.equal(r.code, 403);
  });

  test('an executive INSIDE a branch is refused, including the CEO preset whose branch role is owner', () => {
    assert.equal(runGate({ role: 'custom', groupId: 'g1', groupMemberId: 'm1', actingAs: 'group', chainTier: 'member' }).passed, false);
    assert.equal(runGate({ role: 'owner', groupId: 'g1', groupMemberId: 'm1', actingAs: 'group', chainTier: 'member' }).passed, false);
  });

  test('chainTier owner without a groupId is refused', () => {
    assert.equal(runGate({ role: 'owner', restaurantId: 'r1', chainTier: 'owner' }).passed, false);
  });

  test('a non-chain identity is refused', () => {
    assert.equal(runGate({ role: 'owner', restaurantId: 'r1' }).passed, false);
    assert.equal(runGate(undefined).passed, false);
  });
});

describe('chain tier classifiers', () => {
  test('isChainOwner and isChainMember partition every token with a groupId', async () => {
    const { isChainOwner, isChainMember } = await import('../middleware/groupPermissions.middleware.js');
    const owner = { groupId: 'g', chainTier: 'owner' };
    const exec = { groupId: 'g', chainTier: 'member' };
    const legacy = { groupId: 'g', role: 'group_owner' };
    assert.deepEqual([isChainOwner(owner), isChainMember(owner)], [true, false]);
    assert.deepEqual([isChainOwner(exec), isChainMember(exec)], [false, true]);
    assert.deepEqual([isChainOwner(legacy), isChainMember(legacy)], [false, true], 'no tier fails closed onto the tick layer');
    assert.deepEqual([isChainOwner({ role: 'owner' }), isChainMember({ role: 'owner' })], [false, false]);
    assert.deepEqual([isChainOwner(undefined), isChainMember(undefined)], [false, false]);
  });
});
