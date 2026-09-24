// From-scratch custom roles (#28): the strict allow-list.
//
// A preset built on a BUILT-IN role narrows it — permissions subtract, and an
// unmapped path stays reachable because its own role gate still protects it.
//
// A preset built from SCRATCH has no role beneath it. Nothing is implied, so
// the tick list is the entire grant and anything unlisted is refused. These
// tests pin that inversion, because getting it backwards would silently hand a
// from-scratch member the run of the API.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { enforceModulePermissions, CUSTOM_ROLE } from './modulePermissions.middleware.js';
import { requireRestaurantRole } from './auth.middleware.js';
import { canAccessPath } from '../config/modules.js';

const RID = '64ab1234abcd5678ef901234';
const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});

/** Run the module gate as a from-scratch member. */
const strict = (modulePerms, url, method = 'GET') => {
  const res = mockRes();
  let passed = false;
  enforceModulePermissions(
    { user: { role: CUSTOM_ROLE, modulePerms }, originalUrl: url, method },
    res,
    () => { passed = true; }
  );
  return { passed, res };
};

const U = (p) => `/api/v1/restaurants${p}`;

describe('strict allow-list', () => {
  test('grants exactly what was ticked', () => {
    assert.equal(strict(['orders'], U(`/${RID}/orders`), 'GET').passed, true);
    assert.equal(strict(['orders'], U(`/${RID}/orders/manual`), 'POST').passed, true);
  });

  test('REFUSES an area that was not ticked', () => {
    assert.equal(strict(['orders'], U(`/${RID}/inventory`), 'GET').passed, false);
    assert.equal(strict(['orders'], U(`/${RID}/reports/pnl`), 'GET').passed, false);
  });

  test('REFUSES an UNMAPPED path — the opposite of the narrowing mode', () => {
    // With a built-in role beneath, an unmapped path is waved through because
    // its own role gate protects it. From scratch there is no such gate, so
    // failing open would hand over everything nobody remembered to map.
    assert.equal(strict(['orders'], U(`/${RID}/brand-new-area`), 'GET').passed, false);
  });

  test('an EMPTY tick list grants nothing at all', () => {
    // In narrowing mode an empty list means "role default". Here it must mean
    // "nothing", or a half-built role would be a skeleton key.
    assert.equal(strict([], U(`/${RID}/orders`), 'GET').passed, false);
    assert.equal(strict(undefined, U(`/${RID}/orders`), 'GET').passed, false);
  });

  test('allows GET /me — without it the whole app blanks', () => {
    // The shell loads it on every page. This is the #25 failure mode.
    assert.equal(strict(['orders'], U('/me'), 'GET').passed, true);
  });

  test('governs the REST of /me by the Settings area', () => {
    // /me/settings, /me/payment-config, /me/logo … are ungoverned in narrowing
    // mode (their role gate covers them). In an allow-list that is a hole.
    assert.equal(strict(['orders'], U('/me/payment-config'), 'PATCH').passed, false);
    assert.equal(strict(['settings'], U('/me/payment-config'), 'PATCH').passed, true);
  });

  test('a write to /me is refused even with a GET-level Settings tick', () => {
    assert.equal(strict(['settings:view'], U('/me/settings'), 'PATCH').passed, false);
    assert.equal(strict(['settings:view'], U('/me/settings'), 'GET').passed, true);
  });

  test('honours Choose-level ticks the same way', () => {
    const perms = ['orders:view', 'orders:settle'];
    assert.equal(strict(perms, U(`/${RID}/orders`), 'GET').passed, true);
    assert.equal(strict(perms, U(`/${RID}/orders/a1/settle`), 'POST').passed, true);
    assert.equal(strict(perms, U(`/${RID}/orders/manual`), 'POST').passed, false);
  });

  test('names the area it refused, so the UI can explain', () => {
    const { res } = strict(['orders'], U(`/${RID}/inventory`), 'GET');
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, 'MODULE_FORBIDDEN');
  });
});

describe('a built-in role is completely unaffected', () => {
  const loose = (role, modulePerms, url, method = 'GET') => {
    let passed = false;
    enforceModulePermissions({ user: { role, modulePerms }, originalUrl: url, method },
      mockRes(), () => { passed = true; });
    return passed;
  };

  test('no ticks still means full role access', () => {
    assert.equal(loose('supervisor', undefined, U(`/${RID}/inventory`)), true);
    assert.equal(loose('supervisor', [], U(`/${RID}/inventory`)), true);
  });

  test('unmapped paths still fail OPEN for a built-in role', () => {
    assert.equal(loose('supervisor', ['orders'], U(`/${RID}/brand-new-area`)), true);
  });
});

describe('requireRestaurantRole and the custom role', () => {
  const run = (role, allowed) => {
    const res = mockRes();
    let passed = false;
    requireRestaurantRole(...allowed)({ user: { role, restaurantId: RID } }, res, () => { passed = true; });
    return { passed, res };
  };

  test('defers a custom-role member to the module gate', () => {
    // It matches no built-in list, so the allow-list decides instead.
    assert.equal(run(CUSTOM_ROLE, ['owner', 'manager']).passed, true);
    assert.equal(run(CUSTOM_ROLE, ['owner', 'manager', 'supervisor', 'kitchen']).passed, true);
  });

  test('NEVER lets it through an owner-only route', () => {
    // Otherwise a ticked module could hand out owner powers — the exact
    // widening this whole design exists to prevent.
    const { passed, res } = run(CUSTOM_ROLE, ['owner']);
    assert.equal(passed, false);
    assert.equal(res.statusCode, 403);
  });

  test('leaves every built-in role judged exactly as before', () => {
    assert.equal(run('manager', ['owner', 'manager']).passed, true);
    assert.equal(run('cashier', ['owner', 'manager']).passed, false);
    assert.equal(run('owner', ['owner']).passed, true);
  });

  test('still refuses a user with no restaurant', () => {
    const res = mockRes();
    let passed = false;
    requireRestaurantRole('owner', 'manager')({ user: { role: CUSTOM_ROLE } }, res, () => { passed = true; });
    assert.equal(passed, false);
    assert.equal(res.statusCode, 403);
  });
});

describe('canAccessPath strict flag directly', () => {
  test('strict defaults to off, so existing callers are unchanged', () => {
    assert.equal(canAccessPath(['orders'], `/${RID}/unmapped`, 'GET'), true);
    assert.equal(canAccessPath(['orders'], `/${RID}/unmapped`, 'GET', { strict: true }), false);
  });

  // F1 (I-1): the logo moved out of GET /me into GET /me/logo-print. A
  // strict (from-scratch, #28) role that never ticked Settings still needs
  // the receipt logo, same as it still gets GET /me itself.
  test('strict GET /me/logo-print is allowed, same exemption as GET /me', () => {
    assert.equal(canAccessPath(['orders'], '/me/logo-print', 'GET', { strict: true }), true);
  });

  test('the logo-print exemption does not widen to a write on the logo', () => {
    assert.equal(canAccessPath(['orders'], '/me/logo', 'PUT', { strict: true }), false);
  });

  test('the logo-print exemption is GET-only', () => {
    assert.equal(canAccessPath(['orders'], '/me/logo-print', 'POST', { strict: true }), false);
  });
});
