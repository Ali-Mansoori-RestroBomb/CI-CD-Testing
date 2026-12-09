import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { requireOwnerOrAccountant } from './auth.middleware.js';

describe('requireOwnerOrAccountant', () => {
  function runRoleCheck(role) {
    // The role-check is the 2nd middleware in the array.
    const mw = requireOwnerOrAccountant[1];
    let status = 200; let body = null; let nexted = false;
    const req = { user: { role, restaurantId: 'r1' } };
    const res = { status(s) { status = s; return this; }, json(b) { body = b; return this; } };
    mw(req, res, () => { nexted = true; });
    return { status, body, nexted };
  }

  test('allows owner', () => {
    assert.equal(runRoleCheck('owner').nexted, true);
  });
  test('allows accountant', () => {
    assert.equal(runRoleCheck('accountant').nexted, true);
  });
  test('rejects cashier with 403', () => {
    const r = runRoleCheck('cashier');
    assert.equal(r.nexted, false);
    assert.equal(r.status, 403);
  });
});
