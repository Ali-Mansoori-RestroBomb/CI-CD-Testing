// Route gates are the FIRST layer of role enforcement for HR, so they get pinned
// here. They are not the only layer: owner-only writes also check in the
// controller — upsertEmployment (staffEmployment.controller.js) and reopenDay
// (attendance.controller.js), mirroring reopenDailyStock (dailyStock.controller.js)
// — as defence in depth in case a route ever changes under them. Do not delete
// either check "for consistency" with a controller that has none; both layers
// are deliberate here.
//
// `requireOwner` and `requireOwnerOrManager` are distinguishable by their middleware
// chain: only the owner-or-manager composite includes `enforceModulePermissions`.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import app from '../app.js';
import { routeHandlerNames } from '../config/routeCoverage.js';

const R = '/api/v1/restaurants/:restaurantId';
const names = (path, method) => routeHandlerNames(app, path, method);

describe('HR route gates', () => {
  test('re-opening a locked day is owner-only', () => {
    const chain = names(`${R}/hr/attendance/:date/reopen`, 'POST');
    assert.ok(chain, 'reopen route is not mounted');
    assert.ok(chain.includes('authenticate'), 'reopen is unauthenticated');
    assert.equal(
      chain.includes('enforceModulePermissions'), false,
      'reopen is gated for owner-or-manager; it must be owner-only'
    );
  });

  // REVERSED DELIBERATELY. This asserted the whole endpoint was owner-only.
  // It is now owner-or-manager, because a manager sets someone up and edits
  // their duty pattern. Pay did not open up with it — the wage guard moved
  // INTO the controller, where it can refuse a per-field change a route gate
  // cannot see. That guard is covered in staffEmployment.controller.test.js
  // ('manager access to employment').
  test('writing employment details is open to owner or manager', () => {
    const chain = names(`${R}/hr/people/:staffId`, 'PUT');
    assert.ok(chain, 'people upsert route is not mounted');
    assert.ok(chain.includes('authenticate'), 'people upsert is unauthenticated');
    assert.ok(
      chain.includes('enforceModulePermissions'),
      'people upsert should be owner-or-manager; pay is guarded in the controller'
    );
  });

  test('marking attendance is open to owner or manager', () => {
    const chain = names(`${R}/hr/attendance/:date`, 'PATCH');
    assert.ok(chain, 'patch route is not mounted');
    assert.ok(chain.includes('enforceModulePermissions'), 'patch should be owner-or-manager');
  });

  test('every HR route is plan-gated', () => {
    const routes = [
      [`${R}/hr/attendance`, 'GET'],
      [`${R}/hr/attendance/:date`, 'GET'],
      [`${R}/hr/attendance/:date`, 'PATCH'],
      [`${R}/hr/attendance/:date/reopen`, 'POST'],
      [`${R}/hr/people`, 'GET'],
      [`${R}/hr/people/:staffId`, 'PUT'],
    ];
    for (const [path, method] of routes) {
      const chain = names(path, method);
      assert.ok(chain, `${method} ${path} is not mounted`);
      assert.ok(
        chain.includes('requireActivePlan'),
        `${method} ${path} is missing requireActivePlan`
      );
    }
  });
});
