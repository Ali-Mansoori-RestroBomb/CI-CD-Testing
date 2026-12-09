// Inventory unlock grants (#5). Security-relevant, so the tests are about what
// must NOT work as much as what must.

import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-32-characters-long!!';

const { issueUnlockGrant, verifyUnlockGrant, isInventoryLocked } =
  await import('./inventoryLock.service.js');

const RID = 'rest-1';
const UID = 'user-1';

describe('issue / verify', () => {
  test('a fresh grant verifies for the same restaurant and user', () => {
    const { token } = issueUnlockGrant({ restaurantId: RID, userId: UID });
    assert.equal(verifyUnlockGrant(token, { restaurantId: RID, userId: UID }), true);
  });

  test('returns an expiry the client can show', () => {
    const { expiresAt } = issueUnlockGrant({ restaurantId: RID, userId: UID, ttlMinutes: 5 });
    const mins = (expiresAt.getTime() - Date.now()) / 60000;
    assert.ok(mins > 4.5 && mins <= 5.1, `expected ~5 min, got ${mins}`);
  });
});

describe('a grant cannot be reused where it was not issued', () => {
  test('rejects a different restaurant', () => {
    // A shared terminal or a multi-outlet owner must not carry one unlock across outlets.
    const { token } = issueUnlockGrant({ restaurantId: RID, userId: UID });
    assert.equal(verifyUnlockGrant(token, { restaurantId: 'rest-2', userId: UID }), false);
  });

  test('rejects a different user', () => {
    // Otherwise one manager unlocking would silently authorise everyone on that device.
    const { token } = issueUnlockGrant({ restaurantId: RID, userId: UID });
    assert.equal(verifyUnlockGrant(token, { restaurantId: RID, userId: 'user-2' }), false);
  });
});

describe('tampering', () => {
  test('rejects an expired grant', () => {
    const { token } = issueUnlockGrant({ restaurantId: RID, userId: UID, ttlMinutes: 1 });
    const [b64, sig] = token.split('.');
    const body = Buffer.from(b64, 'base64url').toString().replace(/:\d+$/, `:${Date.now() - 1000}`);
    const forged = `${Buffer.from(body).toString('base64url')}.${sig}`;
    assert.equal(verifyUnlockGrant(forged, { restaurantId: RID, userId: UID }), false);
  });

  test('rejects a payload edited to extend the expiry', () => {
    // The signature covers the expiry, so pushing it out invalidates the grant.
    const { token } = issueUnlockGrant({ restaurantId: RID, userId: UID, ttlMinutes: 1 });
    const [b64, sig] = token.split('.');
    const body = Buffer.from(b64, 'base64url').toString().replace(/:\d+$/, `:${Date.now() + 999_999}`);
    assert.equal(verifyUnlockGrant(`${Buffer.from(body).toString('base64url')}.${sig}`,
      { restaurantId: RID, userId: UID }), false);
  });

  test('rejects a swapped signature', () => {
    const a = issueUnlockGrant({ restaurantId: RID, userId: UID });
    const b = issueUnlockGrant({ restaurantId: 'rest-2', userId: UID });
    const forged = `${a.token.split('.')[0]}.${b.token.split('.')[1]}`;
    assert.equal(verifyUnlockGrant(forged, { restaurantId: RID, userId: UID }), false);
  });

  test('rejects junk without throwing', () => {
    for (const bad of [null, undefined, '', 'nodot', 'a.b', '....', 123, {}]) {
      assert.equal(verifyUnlockGrant(bad, { restaurantId: RID, userId: UID }), false);
    }
  });

  test('rejects a grant minted with a different secret', () => {
    // i.e. the deploy rotated JWT_SECRET — old grants must stop working.
    const { token } = issueUnlockGrant({ restaurantId: RID, userId: UID });
    const original = process.env.JWT_SECRET;
    process.env.JWT_SECRET = 'a-completely-different-secret-value-here!!';
    const ok = verifyUnlockGrant(token, { restaurantId: RID, userId: UID });
    process.env.JWT_SECRET = original;
    assert.equal(ok, false);
  });
});

describe('ttl bounds', () => {
  test('clamps absurd values rather than trusting settings', () => {
    const long = issueUnlockGrant({ restaurantId: RID, userId: UID, ttlMinutes: 99999 });
    assert.ok((long.expiresAt.getTime() - Date.now()) / 60000 <= 241);
    const short = issueUnlockGrant({ restaurantId: RID, userId: UID, ttlMinutes: 0 });
    assert.ok((short.expiresAt.getTime() - Date.now()) / 60000 >= 0.9);
  });
});

describe('isInventoryLocked', () => {
  test('off unless explicitly enabled', () => {
    assert.equal(isInventoryLocked(undefined), false);
    assert.equal(isInventoryLocked({}), false);
    assert.equal(isInventoryLocked({ settings: {} }), false);
    assert.equal(isInventoryLocked({ settings: { inventoryLock: {} } }), false);
    assert.equal(isInventoryLocked({ settings: { inventoryLock: { enabled: true } } }), true);
  });
});
