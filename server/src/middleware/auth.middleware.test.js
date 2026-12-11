import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { requireRestaurantAuth } from './auth.middleware.js';

const RID = '64ab1234abcd5678ef901234';
const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});
/** Run the middleware and report whether it let the request through. */
const run = (user) => {
  const res = mockRes();
  let passed = false;
  requireRestaurantAuth({ user }, res, () => { passed = true; });
  return { passed, res };
};

describe('requireRestaurantAuth', () => {
  test('an ordinary owner passes', () => {
    const { passed } = run({ role: 'owner', restaurantId: RID });
    assert.equal(passed, true);
  });

  test('an ordinary manager passes', () => {
    const { passed } = run({ role: 'manager', restaurantId: RID });
    assert.equal(passed, true);
  });

  test('a kds_device principal is refused, even though it carries restaurantId same as any staff role', () => {
    // This is the guard a kds_device principal (deviceAuth.middleware.js) would
    // otherwise slip through: it has req.user + restaurantId same as staff, and
    // this function has no role allow-list. Explicit deny closes it regardless
    // of which routes end up mounting allowKdsDevice ahead of requireRestaurant.
    const { passed, res } = run({ role: 'kds_device', restaurantId: RID });
    assert.equal(passed, false);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.error, 'Forbidden');
  });

  test('an hr_kiosk principal is refused, even though it carries restaurantId same as any staff role', () => {
    // Mirrors the kds_device case above exactly: hrKioskAuth.middleware.js sets
    // req.user + restaurantId for a device principal too, and this guard has no
    // role allow-list of its own.
    const { passed, res } = run({ role: 'hr_kiosk', restaurantId: RID });
    assert.equal(passed, false);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.error, 'Forbidden');
  });

  test('no req.user at all is unauthorized, not forbidden', () => {
    const { passed, res } = run(undefined);
    assert.equal(passed, false);
    assert.equal(res.statusCode, 401);
  });

  test('a user with no restaurantId is forbidden (unchanged pre-existing behaviour)', () => {
    const { passed, res } = run({ role: 'owner', restaurantId: null });
    assert.equal(passed, false);
    assert.equal(res.statusCode, 403);
  });
});
