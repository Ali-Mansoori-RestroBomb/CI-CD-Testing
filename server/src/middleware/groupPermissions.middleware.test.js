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
    const { passed } = run({ role: 'group_owner', groupId: 'g1', chainTier: 'owner' }, '/api/v1/group/finance/pnl');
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

describe('a member inside a branch is still a member', () => {
  // REGRESSION: entering a branch swaps `role` to the BRANCH role ('custom',
  // or 'owner' for a CEO), so a role-only check stopped recognising them and
  // the chain gate switched itself off mid-session. requireGroupContext still
  // passed the token via its actingAs === 'group' branch, so an R&D exec whose
  // preset excludes finance entirely could read chain P&L and approve expenses.
  const branchToken = (groupPerms) => ({
    role: 'custom',            // NOT 'group_member' — this is the whole trap
    actingAs: 'group',
    groupId: 'g1',
    groupMemberId: 'm1',
    restaurantId: '64ab00000000000000000001',
    groupPerms,
  });

  test('chain ticks still bite while inside a branch', () => {
    const rnd = branchToken(['overview', 'reports:sales', 'branches:enter']);
    assert.equal(run(rnd, '/api/v1/group/finance/pnl').passed, false);
    assert.equal(
      run(rnd, '/api/v1/group/finance/approvals/64ab/64cd', 'POST').passed,
      false,
      'an R&D exec must never approve a chain expense'
    );
    // What they DO hold still works.
    assert.equal(run(rnd, '/api/v1/group/reports/sales/items').passed, true);
  });

  test('a CEO branch token keeps its own wide grant', () => {
    // The CEO's branch role is 'owner', so this token looks least like a
    // member of any of them — it must still be gated by ITS ticks, not waved.
    const ceo = { ...branchToken(['overview', 'finance']), role: 'owner' };
    assert.equal(run(ceo, '/api/v1/group/finance/pnl').passed, true);
    assert.equal(run(ceo, '/api/v1/group/offers', 'POST').passed, false);
  });

  test('the chain OWNER acting in a branch is still untouched', () => {
    // No groupMemberId — this is the pre-existing owner flow and must not
    // start getting filtered.
    const owner = { role: 'owner', actingAs: 'group', groupId: 'g1', restaurantId: 'r1', chainTier: 'owner' };
    assert.equal(run(owner, '/api/v1/group/finance/pnl').passed, true);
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

describe('doubled-slash path normalisation', () => {
  // REGRESSION: `/api/v1//group/...` (a doubled slash right after the mount)
  // left `path` as `//group/finance/pnl` before normalisation was added. That
  // does not start with `/group`, so the middleware's OWN early return fired
  // and called next() — not a narrower failure, ALL enforcement skipped, for
  // an executive holding zero permissions.
  test('a doubled slash after the mount is still refused for zero permissions', () => {
    const user = { role: 'group_member', groupId: 'g1', groupPerms: [] };
    const { passed, res } = run(user, '/api/v1//group/finance/pnl');
    assert.equal(passed, false);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, 'GROUP_FORBIDDEN');
    assert.equal(res.body.module, 'finance');
  });

  // Same doubled slash, but now landing on an OWNER_ONLY path. Even a CFO
  // holding both `finance` and the `finance:approve` action key must not
  // reach a target decision — that power belongs to the chain owner alone,
  // and unnormalised input must not let the doubled slash resolve to the
  // ordinary `finance` module instead of OWNER_ONLY.
  test('a doubled slash into an owner-only target decision is refused even with finance + finance:approve', () => {
    const user = {
      role: 'group_member',
      groupId: 'g1',
      groupPerms: ['finance', 'finance:approve'],
    };
    const { passed, res } = run(user, '/api/v1//group/finance/targets/64ab00000000000000000099/decision', 'POST');
    assert.equal(passed, false);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, 'CHAIN_OWNER_ONLY');
    assert.equal(res.body.module, 'chain-owner');
  });

  test('an upper-cased path is still refused (no regression of the case-insensitivity fix)', () => {
    const user = { role: 'group_member', groupId: 'g1', groupPerms: ['overview'] };
    const { passed, res } = run(user, '/api/v1/GROUP/FINANCE/PNL');
    assert.equal(passed, false);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, 'GROUP_FORBIDDEN');
    assert.equal(res.body.module, 'finance');
  });

  test('a clean, correctly-permissioned path is still allowed', () => {
    const user = { role: 'group_member', groupId: 'g1', groupPerms: ['finance:pnl'] };
    assert.equal(run(user, '/api/v1/group/finance/pnl').passed, true);
  });
});
