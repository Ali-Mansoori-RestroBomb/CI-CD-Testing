// A chain member signs in with the same form as everyone else. Their token
// must carry their own ticks — never the owner's.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { buildGroupMemberToken } from './auth.controller.js';

describe('group member login', () => {
  test('the token carries the member id, group and ticks', () => {
    const payload = buildGroupMemberToken({
      _id: 'm1', groupId: 'g1', email: 'cfo@nineteas.com',
      permissions: ['overview', 'finance'],
    });
    assert.equal(payload.role, 'group_member');
    assert.equal(payload.id, 'm1');
    assert.equal(payload.groupId, 'g1');
    assert.equal(payload.restaurantId, null);
    assert.deepEqual(payload.groupPerms, ['overview', 'finance']);
  });

  test('a member with no ticks gets an empty list, never undefined', () => {
    // canAccessGroupPath treats undefined and [] alike, but a missing claim
    // would be indistinguishable from an old token if that ever changes.
    const payload = buildGroupMemberToken({ _id: 'm1', groupId: 'g1' });
    assert.deepEqual(payload.groupPerms, []);
  });

  test('the token never claims to be the group owner', () => {
    const payload = buildGroupMemberToken({ _id: 'm1', groupId: 'g1', permissions: [] });
    assert.notEqual(payload.role, 'group_owner');
  });
});

test('an executive token says chainTier member', () => {
  const t = buildGroupMemberToken({ _id: 'm1', groupId: 'g1', permissions: ['overview'], email: 'e@x.com' });
  assert.equal(t.chainTier, 'member');
});
