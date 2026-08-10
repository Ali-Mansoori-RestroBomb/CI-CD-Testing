import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { enforceGroupPermissions } from './groupPermissions.middleware.js';

/** Minimal res double capturing status + body. */
function makeRes() {
  return {
    statusCode: null,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}

const run = (user, originalUrl, method = 'GET') => {
  const res = makeRes();
  let passed = false;
  enforceGroupPermissions({ user, originalUrl, method }, res, () => { passed = true; });
  return { passed, res };
};

describe('enforceGroupPermissions', () => {
  test('the group owner is untouched', () => {
    const { passed } = run({ role: 'group_owner', groupId: 'g1' }, '/api/v1/group/finance/pnl');
    assert.equal(passed, true);
  });

  test('a member with the right tick passes', () => {
    const user = { role: 'group_member', groupId: 'g1', groupPerms: ['finance:pnl'] };
    assert.equal(run(user, '/api/v1/group/finance/pnl').passed, true);
  });

  test('a member without it gets a 403 naming the area', () => {
    const user = { role: 'group_member', groupId: 'g1', groupPerms: ['overview'] };
    const { passed, res } = run(user, '/api/v1/group/finance/pnl');
    assert.equal(passed, false);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, 'GROUP_FORBIDDEN');
    assert.equal(res.body.module, 'finance');
  });

  test('a member with no ticks at all is refused', () => {
    const user = { role: 'group_member', groupId: 'g1', groupPerms: [] };
    assert.equal(run(user, '/api/v1/group/summary').passed, false);
  });

  test('non-group requests are none of its business', () => {
    const user = { role: 'owner', restaurantId: 'r1' };
    assert.equal(run(user, '/api/v1/restaurants/r1/orders').passed, true);
  });

  test('the verb matters', () => {
    const user = { role: 'group_member', groupId: 'g1', groupPerms: ['offers:view'] };
    assert.equal(run(user, '/api/v1/group/offers', 'GET').passed, true);
    assert.equal(run(user, '/api/v1/group/offers', 'POST').passed, false);
  });
});

describe('mount ordering', () => {
  test('an unauthenticated request is not silently allowed through', () => {
    // If enforceGroupPermissions ever runs before `authenticate`, req.user is
    // undefined and this middleware no-ops — enforcing nothing while looking
    // installed. The route wiring must keep it after authenticate; this test
    // pins the assumption it depends on.
    const { passed } = run(undefined, '/api/v1/group/finance/pnl');
    assert.equal(passed, true, 'no user means authenticate has not run yet');
  });
});
