// Express routes case-insensitively; this layer compared case-sensitively and
// failed OPEN on a miss.
//
// A staff member restricted to `orders` reached /expenses by upper-casing one
// path segment, bypassing the entire #28 permission layer. Verified against a
// live Express router before this fix: /api/v1/RESTAURANTS/<rid>/expenses
// returns 200 and routes to the same handler as the lowercase form, while
// scopedPath returned null for it — and null means "not ours to gate".

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { scopedPath, enforceModulePermissions } from './modulePermissions.middleware.js';

function mkRes() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }

const RID = '64ab00000000000000000001';

describe('scopedPath is case-insensitive, because Express routing is', () => {
  test('an upper-cased mount still resolves', () => {
    assert.equal(scopedPath(`/api/v1/RESTAURANTS/${RID}/expenses`), `/${RID}/expenses`);
    assert.equal(scopedPath(`/API/V1/restaurants/${RID}/expenses`), `/${RID}/expenses`);
    assert.equal(scopedPath(`/API/V1/RESTAURANTS/${RID}/EXPENSES`), `/${RID}/expenses`);
  });

  test('a genuinely unrelated path is still not restaurant-scoped', () => {
    assert.equal(scopedPath('/api/v1/superadmin/groups'), null);
    assert.equal(scopedPath('/api/v1/public/menu'), null);
    assert.equal(scopedPath(''), null);
    assert.equal(scopedPath(undefined), null);
  });
});

describe('module ticks bite whatever the casing', () => {
  const run = (user, url, method = 'GET') => {
    let passed = false;
    enforceModulePermissions({ user, originalUrl: url, method }, mkRes(), () => { passed = true; });
    return passed;
  };

  test('a cashier restricted to orders cannot reach expenses by changing case', () => {
    const cashier = { role: 'cashier', restaurantId: RID, modulePerms: ['orders'] };
    for (const url of [
      `/api/v1/restaurants/${RID}/expenses`,
      `/api/v1/RESTAURANTS/${RID}/expenses`,
      `/API/V1/restaurants/${RID}/expenses`,
      `/api/v1/Restaurants/${RID}/Expenses`,
    ]) {
      assert.equal(run(cashier, url), false, `${url} escaped the permission layer`);
    }
  });

  test('what they DO hold still works, in either case', () => {
    const cashier = { role: 'cashier', restaurantId: RID, modulePerms: ['orders'] };
    assert.equal(run(cashier, `/api/v1/restaurants/${RID}/orders`), true);
    assert.equal(run(cashier, `/api/v1/RESTAURANTS/${RID}/orders`), true);
  });

  test('a staff member with NO ticks is unaffected — role default, as before', () => {
    // The invariant that keeps every existing staff member working untouched.
    const plain = { role: 'manager', restaurantId: RID };
    assert.equal(run(plain, `/api/v1/restaurants/${RID}/expenses`), true);
    assert.equal(run(plain, `/api/v1/RESTAURANTS/${RID}/expenses`), true);
  });

  test('a non-restaurant route is still none of this layer\'s business', () => {
    const cashier = { role: 'cashier', restaurantId: RID, modulePerms: ['orders'] };
    assert.equal(run(cashier, '/api/v1/superadmin/groups'), true);
  });
});
