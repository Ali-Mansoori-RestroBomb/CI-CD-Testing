// server/src/routes/adjustmentRouteGates.test.js
//
// The route gates are the FIRST layer of role enforcement in this codebase,
// and for these four they are the only one — approve, reject, void and
// mark-paid carry no controller role check. Voiding an adjustment erases a
// debt someone owes the business, so these gates are pinned here rather than
// assumed.
//
// requireOwner and requireOwnerOrManager are distinguishable by their chain:
// only the owner-or-manager composite includes enforceModulePermissions.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import app from '../app.js';
import { routeHandlerNames } from '../config/routeCoverage.js';

const R = '/api/v1/restaurants/:restaurantId';
const names = (path, method) => routeHandlerNames(app, path, method);

const OWNER_ONLY = [
  [`${R}/hr/adjustments/:id/approve`, 'POST'],
  [`${R}/hr/adjustments/:id/reject`, 'POST'],
  [`${R}/hr/adjustments/:id/void`, 'POST'],
  [`${R}/hr/adjustments/:id/mark-paid`, 'POST'],
];
const OWNER_OR_MANAGER = [
  [`${R}/hr/adjustments`, 'GET'],
  [`${R}/hr/adjustments`, 'POST'],
];

/**
 * authenticate · authorize('owner') · requireOutletMatch · requireHrFlag ·
 * requireActivePlan · requirePlanFeature('hr') · validateObjectId('id') · handler
 *
 * The count is asserted because the checks above cannot be. `authorize('owner')`
 * is an anonymous closure, so a downgrade to a bare `[authenticate]` chain still
 * satisfies "authenticate is present" and "enforceModulePermissions is absent" —
 * it would look owner-only while being open to every logged-in role. Dropping
 * the authorize drops one entry, and that is visible.
 */
const OWNER_ONLY_CHAIN_LENGTH = 8;

describe('adjustment route gates', () => {
  test('approve, reject, void and mark-paid are owner-only', () => {
    for (const [path, method] of OWNER_ONLY) {
      const chain = names(path, method);
      assert.ok(chain, `${method} ${path} is not mounted`);
      assert.ok(chain.includes('authenticate'), `${method} ${path} is unauthenticated`);
      assert.equal(
        chain.includes('enforceModulePermissions'), false,
        `${method} ${path} is gated for owner-or-manager; it must be owner-only`
      );
      assert.equal(
        chain.length, OWNER_ONLY_CHAIN_LENGTH,
        `${method} ${path} has ${chain.length} middlewares, expected ${OWNER_ONLY_CHAIN_LENGTH}: ${chain.join(' · ')}`
      );
    }
  });

  test('listing and recording are open to owner or manager', () => {
    for (const [path, method] of OWNER_OR_MANAGER) {
      const chain = names(path, method);
      assert.ok(chain, `${method} ${path} is not mounted`);
      assert.ok(chain.includes('enforceModulePermissions'), `${method} ${path} should be owner-or-manager`);
    }
  });

  test('every adjustment route is behind the HR flag and an active plan', () => {
    for (const [path, method] of [...OWNER_ONLY, ...OWNER_OR_MANAGER]) {
      const chain = names(path, method);
      assert.ok(chain.includes('requireHrFlag'), `${method} ${path} is missing requireHrFlag`);
      assert.ok(chain.includes('requireOutletMatch'), `${method} ${path} is missing requireOutletMatch`);
      assert.ok(chain.includes('requireActivePlan'), `${method} ${path} is missing requireActivePlan`);
    }
  });

  test('the outlet check runs BEFORE the flag gate, so status codes are not an oracle', () => {
    for (const [path, method] of [...OWNER_ONLY, ...OWNER_OR_MANAGER]) {
      const chain = names(path, method);
      assert.ok(
        chain.indexOf('requireOutletMatch') < chain.indexOf('requireHrFlag'),
        `${method} ${path}: a cross-tenant caller must be refused before the flag is consulted`
      );
    }
  });
});
