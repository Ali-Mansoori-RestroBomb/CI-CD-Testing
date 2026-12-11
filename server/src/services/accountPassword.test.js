/**
 * verifyOwnAccountPassword — one answer to "is this the caller's own password",
 * shared by the inventory unlock and the cancel gate so the two cannot drift.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { verifyOwnAccountPassword } from './accountPassword.service.js';

const lean = (doc) => ({ findById: () => ({ select: () => ({ lean: async () => doc }) }) });
const compare = async (plain, hash) => hash === `hashed:${plain}`;

describe('verifyOwnAccountPassword', () => {
  const deps = (ownerDoc, staffDoc) => ({
    Restaurant: lean(ownerDoc), Staff: lean(staffDoc), comparePassword: compare,
  });

  test("an owner is checked against the restaurant's own hash", async () => {
    const d = deps({ owner: { passwordHash: 'hashed:s3cret' } }, null);
    assert.equal(await verifyOwnAccountPassword({ role: 'owner', restaurantId: 'r1' }, 's3cret', d), true);
    assert.equal(await verifyOwnAccountPassword({ role: 'owner', restaurantId: 'r1' }, 'wrong', d), false);
  });

  test('a manager is checked against their Staff row', async () => {
    const d = deps(null, { passwordHash: 'hashed:letmein' });
    assert.equal(await verifyOwnAccountPassword({ role: 'manager', id: 'u1' }, 'letmein', d), true);
    assert.equal(await verifyOwnAccountPassword({ role: 'manager', id: 'u1' }, 'letmeout', d), false);
  });

  test('an account with no hash is refused, never accepted by accident', async () => {
    assert.equal(await verifyOwnAccountPassword({ role: 'owner', restaurantId: 'r1' }, 'x', deps({}, null)), false);
    assert.equal(await verifyOwnAccountPassword({ role: 'manager', id: 'u1' }, 'x', deps(null, null)), false);
  });

  test('an empty password is refused without touching the database', async () => {
    let touched = false;
    const spy = { findById: () => { touched = true; return { select: () => ({ lean: async () => null }) }; } };
    assert.equal(await verifyOwnAccountPassword({ role: 'owner' }, '', { Restaurant: spy, Staff: spy, comparePassword: compare }), false);
    assert.equal(touched, false);
  });

  test('a missing account still runs a compare, so timing says nothing', async () => {
    let compares = 0;
    const counting = async (...a) => { compares += 1; return compare(...a); };
    await verifyOwnAccountPassword({ role: 'manager', id: 'u1' }, 'x',
      { Restaurant: lean(null), Staff: lean(null), comparePassword: counting });
    assert.equal(compares, 1, 'compared against a dummy hash rather than returning early');
  });
});
