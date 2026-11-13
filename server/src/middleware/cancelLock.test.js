/**
 * Cancel lock — owner or manager only, their own password, every single time.
 *
 * La Tinns, 2026-11-13. The thing it has to stop is a quiet void that removes a
 * paid order from the day's takings, so there is deliberately no unlock window.
 */
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { requireCancelPassword } from './cancelLock.middleware.js';
import Restaurant from '../models/Restaurant.js';
import * as accountPassword from '../services/accountPassword.service.js';

function mockRes() {
  return {
    statusCode: 200, body: null,
    status(c) { this.statusCode = c; return this; },
    json(d) { this.body = d; return this; },
  };
}
const req = (over = {}) => ({
  user: { id: 'u1', role: 'manager', restaurantId: 'r1' },
  body: {}, params: {}, get() { return undefined; }, ...over,
});

describe('requireCancelPassword', () => {
  let lockEnabled, passwordOk, origFind, origVerify;

  beforeEach(() => {
    lockEnabled = true; passwordOk = true;
    origFind = Restaurant.findById;
    origVerify = accountPassword.verifyOwnAccountPassword;
    Restaurant.findById = () => ({ select: () => ({ lean: async () => ({ settings: { cancelLock: { enabled: lockEnabled } } }) }) });
  });

  const run = async (r) => {
    const res = mockRes();
    let passed = false;
    await requireCancelPassword(r, res, () => { passed = true; });
    Restaurant.findById = origFind;
    return { res, passed };
  };

  test('an outlet without the lock is untouched', async () => {
    lockEnabled = false;
    const { passed } = await run(req({ body: {} }));
    assert.equal(passed, true, 'no password demanded where it was never asked for');
  });

  test('a cashier is refused even though the route allows the role', async () => {
    const { res, passed } = await run(req({ user: { id: 'u2', role: 'cashier', restaurantId: 'r1' }, body: { password: 'x' } }));
    assert.equal(passed, false);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, 'CANCEL_ROLE');
  });

  test('a supervisor is refused too', async () => {
    const { res } = await run(req({ user: { id: 'u3', role: 'supervisor', restaurantId: 'r1' }, body: { password: 'x' } }));
    assert.equal(res.statusCode, 403);
  });

  test('no password asks for one, as 423 not 401', async () => {
    // 401 would bounce the user to the login screen mid-service.
    const { res, passed } = await run(req({ body: {} }));
    assert.equal(passed, false);
    assert.equal(res.statusCode, 423);
    assert.equal(res.body.code, 'CANCEL_LOCKED');
  });
});

describe('requireCancelPassword — password checking', () => {
  test('a wrong password is refused and a right one passes', async () => {
    const origFind = Restaurant.findById;
    Restaurant.findById = () => ({ select: () => ({ lean: async () => ({ settings: { cancelLock: { enabled: true } } }) }) });
    const Staff = (await import('../models/Staff.js')).default;
    const origStaff = Staff.findById;
    const { hashPassword } = await import('../services/auth.service.js');
    const hash = await hashPassword('correct-horse');
    Staff.findById = () => ({ select: () => ({ lean: async () => ({ passwordHash: hash }) }) });

    const callWith = async (password) => {
      const res = mockRes();
      let passed = false;
      const r = { user: { id: 'u1', role: 'manager', restaurantId: 'r1' }, body: { password }, params: {}, get: () => undefined };
      await requireCancelPassword(r, res, () => { passed = true; });
      return { res, passed, r };
    };

    const bad = await callWith('guess');
    assert.equal(bad.passed, false);
    assert.equal(bad.res.statusCode, 423);
    assert.equal(bad.res.body.code, 'CANCEL_PASSWORD');

    const good = await callWith('correct-horse');
    assert.equal(good.passed, true);
    // It must still reach cancelOrder: that handler has its own older gate for
    // SETTLED orders reading req.body.password, and stripping it here made every
    // settled cancel fail with "Password required".
    assert.equal(good.r.body.password, 'correct-horse', 'password left intact for the settled-order gate');

    Restaurant.findById = origFind;
    Staff.findById = origStaff;
  });
});
