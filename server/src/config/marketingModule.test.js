// Marketing Kit is nine powers, not one. A CMO runs campaigns; unlinking the
// restaurant's Google Business account is not the same job, and a single tick
// could not tell them apart.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { canAccessPath, moduleForPath, sanitizePermissions } from './modules.js';

const RID = '64ab00000000000000000001';
const p = (s) => `/${RID}/marketing${s}`;

describe('marketing module', () => {
  test('marketing paths resolve to the marketing module, not guests', () => {
    assert.equal(moduleForPath(p('/broadcasts'), 'GET'), 'marketing');
    assert.equal(moduleForPath(p('/social'), 'GET'), 'marketing');
    // /reviews (in-house) is a DIFFERENT area and must stay under guests.
    assert.equal(moduleForPath(`/${RID}/reviews`, 'GET'), 'guests');
  });

  test('a campaigns tick does not reach the Google account link', () => {
    const perms = ['marketing:campaigns'];
    assert.equal(canAccessPath(perms, p('/broadcasts'), 'GET'), true);
    assert.equal(canAccessPath(perms, p('/broadcasts'), 'POST'), true);
    assert.equal(canAccessPath(perms, p('/google/disconnect'), 'POST'), false);
    assert.equal(canAccessPath(perms, p('/settings'), 'PATCH'), false);
  });

  test('sub-areas map to their own keys', () => {
    assert.equal(canAccessPath(['marketing:content'], p('/social/generate'), 'POST'), true);
    assert.equal(canAccessPath(['marketing:content'], p('/special'), 'PUT'), true);
    assert.equal(canAccessPath(['marketing:events'], p('/events'), 'POST'), true);
    assert.equal(canAccessPath(['marketing:leads'], p('/catering-leads'), 'GET'), true);
    assert.equal(canAccessPath(['marketing:redeem'], p('/vouchers/ABC123/redeem'), 'POST'), true);
    assert.equal(canAccessPath(['marketing:home'], p('/stats'), 'GET'), true);
    // Refreshing Google reviews is review work, not account-link work.
    assert.equal(canAccessPath(['marketing:reviews'], p('/google/refresh'), 'POST'), true);
    assert.equal(canAccessPath(['marketing:reviews'], p('/google/connect'), 'GET'), false);
  });

  test('an events tick does not leak into campaigns', () => {
    assert.equal(canAccessPath(['marketing:events'], p('/broadcasts'), 'POST'), false);
  });

  test('LEGACY: an existing guests:marketing tick still opens the whole Kit', () => {
    // Nobody may lose the Kit on deploy day.
    for (const legacy of [['guests:marketing'], ['guests']]) {
      assert.equal(canAccessPath(legacy, p('/broadcasts'), 'POST'), true, legacy[0]);
      assert.equal(canAccessPath(legacy, p('/google/disconnect'), 'POST'), true, legacy[0]);
      assert.equal(canAccessPath(legacy, p('/settings'), 'PATCH'), true, legacy[0]);
    }
  });

  test('LEGACY: guests:marketing survives sanitisation', () => {
    assert.deepEqual(sanitizePermissions(['guests:marketing']), ['guests:marketing']);
  });

  test('/me/send-marketing-push follows the Kit, not guests', () => {
    // It sat under `guests` because the Kit did. When marketing was promoted
    // out, this one route was left behind pointing at the old module while its
    // FEATURE key already said marketing — so no tick on either side reached it.
    const push = '/me/send-marketing-push';
    assert.equal(moduleForPath(push, 'POST'), 'marketing');
    assert.equal(canAccessPath(['marketing'], push, 'POST'), true);
    assert.equal(canAccessPath(['marketing:campaigns'], push, 'POST'), true);
    assert.equal(canAccessPath(['guests'], push, 'POST'), true, 'legacy full guests');
    assert.equal(canAccessPath(['guests:marketing'], push, 'POST'), true, 'legacy Kit tick');
    // Not every Kit key: sending a push is campaign work, not events work.
    assert.equal(canAccessPath(['marketing:events'], push, 'POST'), false);
  });
});
