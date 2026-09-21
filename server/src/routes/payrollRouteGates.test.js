// server/src/routes/payrollRouteGates.test.js
//
// Every payroll endpoint is OWNER-ONLY, including the reads, and that is the
// only place the distinction can be made: the `hr` permission module declares
// exactly one segment, so `hr:view` grants every GET in the module and there is
// no tick a restaurant could clear that hides the wage column from a manager.
// A regression here is silent — the screen would still work, for the wrong
// people.
//
// requireOwner and requireOwnerOrManager are distinguishable by their chain:
// only the owner-or-manager composite includes enforceModulePermissions.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import app from '../app.js';
import { routeHandlerNames, collectMountedPaths } from '../config/routeCoverage.js';
import { moduleForPath } from '../config/modules.js';

const R = '/api/v1/restaurants/:restaurantId';
const names = (path, method) => routeHandlerNames(app, path, method);

const PAYROLL_ROUTES = [
  [`${R}/hr/payroll/rules`, 'GET'],
  [`${R}/hr/payroll/rules`, 'PUT'],
  [`${R}/hr/payroll`, 'GET'],
  [`${R}/hr/payroll/:year/:month/compute`, 'POST'],
  [`${R}/hr/payroll/:runId`, 'GET'],
  [`${R}/hr/payroll/:runId`, 'DELETE'],
  [`${R}/hr/payroll/:runId/approve`, 'POST'],
  [`${R}/hr/payroll/:runId/pay`, 'POST'],
  [`${R}/hr/payroll/:runId/payslip/:staffId`, 'GET'],
  [`${R}/hr/payroll/:runId/payout-sheet`, 'GET'],
];

describe('payroll route gates', () => {
  test('every payroll route is mounted', () => {
    for (const [path, method] of PAYROLL_ROUTES) {
      assert.ok(names(path, method), `${method} ${path} is not mounted`);
    }
  });

  test('every payroll route is owner-only — the GETs included', () => {
    for (const [path, method] of PAYROLL_ROUTES) {
      const chain = names(path, method);
      assert.ok(chain.includes('authenticate'), `${method} ${path} is unauthenticated`);
      assert.equal(
        chain.includes('enforceModulePermissions'), false,
        `${method} ${path} is gated for owner-or-manager; every payroll line carries a wage`,
      );
    }
  });

  test('every payroll route carries the outlet check, the HR flag and the plan gates', () => {
    for (const [path, method] of PAYROLL_ROUTES) {
      const chain = names(path, method);
      assert.ok(chain.includes('requireOutletMatch'), `${method} ${path} is missing requireOutletMatch`);
      assert.ok(chain.includes('requireHrFlag'), `${method} ${path} is missing requireHrFlag`);
      assert.ok(chain.includes('requireActivePlan'), `${method} ${path} is missing requireActivePlan`);
    }
  });

  test('the outlet check runs BEFORE the flag gate, so status codes are not an oracle', () => {
    for (const [path, method] of PAYROLL_ROUTES) {
      const chain = names(path, method);
      assert.ok(
        chain.indexOf('requireOutletMatch') < chain.indexOf('requireHrFlag'),
        `${method} ${path}: a cross-tenant caller must be refused before the flag is consulted`,
      );
    }
  });

  // The chain length is asserted because the checks above cannot be:
  // `authorize('owner')` is an anonymous closure, so a downgrade to a bare
  // `[authenticate]` chain would still satisfy "authenticate is present" and
  // "enforceModulePermissions is absent" — it would look owner-only while being
  // open to every logged-in role. Dropping the authorize drops one entry, and
  // that is visible. Same guard adjustmentRouteGates.test.js uses.
  test('the owner-only chain is the length it should be', () => {
    // authenticate · authorize('owner') · requireOutletMatch · requireHrFlag ·
    // requireActivePlan · requirePlanFeature('hr') · handler
    const WITHOUT_ID = 7;
    // ...plus validateObjectId('runId') on the routes that take one.
    const WITH_ID = 8;
    const expectations = new Map([
      [`GET ${R}/hr/payroll/rules`, WITHOUT_ID],
      [`PUT ${R}/hr/payroll/rules`, WITHOUT_ID],
      [`GET ${R}/hr/payroll`, WITHOUT_ID],
      [`POST ${R}/hr/payroll/:year/:month/compute`, WITHOUT_ID],
      [`GET ${R}/hr/payroll/:runId`, WITH_ID],
      [`DELETE ${R}/hr/payroll/:runId`, WITH_ID],
      [`POST ${R}/hr/payroll/:runId/approve`, WITH_ID],
      [`POST ${R}/hr/payroll/:runId/pay`, WITH_ID],
      [`GET ${R}/hr/payroll/:runId/payslip/:staffId`, WITH_ID],
      [`GET ${R}/hr/payroll/:runId/payout-sheet`, WITH_ID],
    ]);
    for (const [path, method] of PAYROLL_ROUTES) {
      const chain = names(path, method);
      const expected = expectations.get(`${method} ${path}`);
      assert.equal(
        chain.length, expected,
        `${method} ${path} has ${chain.length} middlewares, expected ${expected}: ${chain.join(' · ')}`,
      );
    }
  });

  test('every payroll path resolves to the hr module', () => {
    for (const [path, method] of PAYROLL_ROUTES) {
      const scoped = path.slice('/api/v1/restaurants'.length).replace(/:[a-zA-Z]+/g, 'RID');
      assert.equal(moduleForPath(scoped, method), 'hr', `${method} ${path} must resolve to hr`);
    }
  });

  // The rules routes are mounted BEFORE /payroll/:runId. Reversed, `GET
  // /payroll/rules` matches the :runId route first and validateObjectId refuses
  // the word "rules" with a 400 — a working endpoint broken by mount order
  // alone, and invisible to every assertion above, because both routes exist
  // either way. Express matches in registration order, so the order in the
  // decoded path list IS the behaviour.
  test('/payroll/rules is mounted before /payroll/:runId', () => {
    const paths = collectMountedPaths(app, '/api/v1/restaurants');
    const at = (suffix) => paths.findIndex((p) => p.endsWith(suffix));
    assert.ok(at('/hr/payroll/rules') >= 0, 'the rules route is not mounted');
    assert.ok(
      at('/hr/payroll/rules') < at('/hr/payroll/:runId'),
      'the rules route must be registered first or ":runId" swallows it',
    );
  });
});
