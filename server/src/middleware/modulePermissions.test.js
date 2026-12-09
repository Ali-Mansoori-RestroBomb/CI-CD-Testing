import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { enforceModulePermissions, scopedPath } from './modulePermissions.middleware.js';

const RID = '64ab1234abcd5678ef901234';
const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});
/** Run the middleware and report whether it let the request through. */
const run = (modulePerms, url, method = 'GET') => {
  const res = mockRes();
  let passed = false;
  enforceModulePermissions(
    { user: { modulePerms }, originalUrl: url, method },
    res,
    () => { passed = true; }
  );
  return { passed, res };
};

describe('scopedPath', () => {
  test('strips the mount so the module map sees a stable path', () => {
    assert.equal(scopedPath(`/api/v1/restaurants/${RID}/inventory/x`), `/${RID}/inventory/x`);
  });

  test('drops the query string', () => {
    assert.equal(scopedPath(`/api/v1/restaurants/${RID}/inventory?date=2026-08-06`), `/${RID}/inventory`);
  });

  test('returns null for a route outside the restaurant mount', () => {
    assert.equal(scopedPath('/api/v1/auth/login'), null);
    assert.equal(scopedPath('/api/v1/rider/orders'), null);
    assert.equal(scopedPath(undefined), null);
  });
});

describe('enforceModulePermissions', () => {
  test('the sheet scenario: Orders ticked, Inventory left unchecked', () => {
    assert.equal(run(['orders'], `/api/v1/restaurants/${RID}/orders/manual`).passed, true);

    const denied = run(['orders'], `/api/v1/restaurants/${RID}/inventory/ingredients`);
    assert.equal(denied.passed, false);
    assert.equal(denied.res.statusCode, 403);
    assert.equal(denied.res.body.code, 'MODULE_FORBIDDEN');
  });

  test('names the module, so the UI can say WHICH access is missing', () => {
    const denied = run(['orders'], `/api/v1/restaurants/${RID}/reports/pnl`);
    assert.equal(denied.res.body.module, 'reports');
  });

  test('a staff member with NO ticks is untouched', () => {
    // The safety property: shipping this changes nothing for anyone until an
    // owner deliberately narrows someone.
    assert.equal(run(undefined, `/api/v1/restaurants/${RID}/inventory/x`).passed, true);
    assert.equal(run([], `/api/v1/restaurants/${RID}/inventory/x`).passed, true);
  });

  test('an owner (no staff token, so no ticks) is never restricted', () => {
    const res = mockRes();
    let passed = false;
    enforceModulePermissions({ user: { role: 'owner' }, originalUrl: `/api/v1/restaurants/${RID}/inventory/x` }, res, () => { passed = true; });
    assert.equal(passed, true);
  });

  test('leaves the restaurant bootstrap alone', () => {
    // /restaurants/me is loaded by the shell on every page — gating it would
    // blank the whole app, which is the bug #25 was about.
    assert.equal(run(['orders'], '/api/v1/restaurants/me').passed, true);
  });

  test('ignores routes outside the restaurant mount', () => {
    assert.equal(run(['orders'], '/api/v1/auth/login').passed, true);
  });

  test('an unmapped area is allowed even under a narrow tick list', () => {
    // Failing open is deliberate: the endpoint still has its own role gate, so
    // it stays protected — it just is not further narrowed. Failing closed
    // would lock staff out of endpoints nobody remembered to map.
    assert.equal(run(['orders'], `/api/v1/restaurants/${RID}/brand-new-thing`).passed, true);
  });

  test('several ticks compose', () => {
    const perms = ['orders', 'menu'];
    assert.equal(run(perms, `/api/v1/restaurants/${RID}/menu/items`).passed, true);
    assert.equal(run(perms, `/api/v1/restaurants/${RID}/expenses`).passed, false);
  });

  test('tolerates a request with no user rather than throwing', () => {
    const res = mockRes();
    let passed = false;
    enforceModulePermissions({ originalUrl: '/api/v1/restaurants/me' }, res, () => { passed = true; });
    assert.equal(passed, true);
  });
});


describe('view-only through the middleware', () => {
  test('reads pass, writes do not', () => {
    assert.equal(run(['orders:view'], `/api/v1/restaurants/${RID}/orders`, 'GET').passed, true);
    assert.equal(run(['orders:view'], `/api/v1/restaurants/${RID}/orders/manual`, 'POST').passed, false);
  });

  test('a granted action passes on its own verb and path', () => {
    const perms = ['orders:view', 'orders:settle'];
    assert.equal(run(perms, `/api/v1/restaurants/${RID}/orders/a1/settle`, 'POST').passed, true);
    assert.equal(run(perms, `/api/v1/restaurants/${RID}/orders/manual`, 'POST').passed, false);
  });
});
