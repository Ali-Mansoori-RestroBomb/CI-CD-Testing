// Two independent guards protect branch entry: the `branches:enter` tick says
// whether this person may use the feature at all, and member.branches[] says
// which branches. Losing one must not open the other.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { buildBranchToken, effectiveAccess } from './group.controller.js';

const RID = '64ab00000000000000000001';

describe('effectiveAccess', () => {
  test('view at either layer wins', () => {
    assert.equal(effectiveAccess('full', 'full'), 'full');
    assert.equal(effectiveAccess('view', 'full'), 'view');
    assert.equal(effectiveAccess('full', 'view'), 'view');
    assert.equal(effectiveAccess('view', 'view'), 'view');
  });

  test('a missing value is treated as view, never as full', () => {
    // Failing safe: an absent grant must not become the widest one.
    assert.equal(effectiveAccess(undefined, 'full'), 'view');
    assert.equal(effectiveAccess('full', undefined), 'view');
  });
});

describe('buildBranchToken', () => {
  const member = { _id: 'm1', email: 'rnd@nineteas.com' };
  const scope = { restaurantId: RID, role: 'custom', permissions: ['menu', 'inventory'], access: 'full' };

  test('mints the member role and ticks, not owner', () => {
    const t = buildBranchToken(member, scope, { access: 'full' }, 'g1');
    assert.equal(t.role, 'custom');
    assert.notEqual(t.role, 'owner');
    assert.deepEqual(t.modulePerms, ['menu', 'inventory']);
    assert.equal(t.restaurantId, RID);
    assert.equal(t.actingAs, 'group');
    assert.equal(t.groupId, 'g1');
  });

  test('stamps groupMemberId so resume knows who came back', () => {
    const t = buildBranchToken(member, scope, { access: 'full' }, 'g1');
    assert.equal(t.groupMemberId, 'm1');
  });

  test('a view-only branch link forces view even on a full grant', () => {
    const t = buildBranchToken(member, scope, { access: 'view' }, 'g1');
    assert.equal(t.access, 'view');
  });
});

describe('resume does not escalate', () => {
  test('a branch token stamped with groupMemberId is a member, not the owner', () => {
    const t = buildBranchToken(
      { _id: 'm1' },
      { restaurantId: RID, role: 'custom', permissions: [], access: 'full' },
      { access: 'full' },
      'g1'
    );
    // resumeGroup keys off exactly this claim.
    assert.ok(t.groupMemberId, 'branch tokens must carry groupMemberId');
    assert.equal(t.actingAs, 'group');
  });
});

test('a member branch token says chainTier member', () => {
  const t = buildBranchToken({ _id: 'm1', permissions: [], email: 'e@x.com' },
    { restaurantId: 'r1', role: 'custom', access: 'full', permissions: [] }, { access: 'full' }, 'g1');
  assert.equal(t.chainTier, 'member');
});
