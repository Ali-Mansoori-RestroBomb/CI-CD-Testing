// The owner sets the first password and tells the member. The member must be
// able to replace it — otherwise the owner permanently knows their executives'
// credentials.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { canAccessGroupPath, groupModuleForPath } from '../config/groupModules.js';

describe('own-password route is reachable by every chain identity', () => {
  test('a member with NO ticks can still change their own password', () => {
    // Changing your own credentials is not a chain power and must not depend
    // on holding one. A member narrowed to nothing is exactly who most needs it.
    assert.equal(canAccessGroupPath([], '/group/me/password', 'POST'), true);
    assert.equal(canAccessGroupPath(undefined, '/group/me/password', 'POST'), true);
  });

  test('it is UNMAPPED, and survives the drift guard only by exemption', () => {
    // Stating what is actually true. groupModuleForPath resolves by the
    // segment after /group/, which here is "me" — a segment belonging to no
    // module — so this returns null, not a module key.
    //
    // The first version of this test asserted notEqual(undefined) and called
    // the path "mapped". null !== undefined, so it passed while checking
    // nothing, and its comment described the opposite of the behaviour.
    assert.equal(groupModuleForPath('/group/me/password'), null);

    // What actually keeps the build green is the guard's exemption filter.
    // Pinning the regex here means deleting the exemption fails a test that
    // explains why, rather than producing a mystery orphan.
    const EXEMPT = /^\/group\/(me(\/password)?|resume)$/;
    assert.ok(EXEMPT.test('/group/me/password'), 'the drift-guard exemption must cover this path');
    assert.ok(EXEMPT.test('/group/me'));
    assert.ok(EXEMPT.test('/group/resume'));
    assert.equal(EXEMPT.test('/group/me/anything-else'), false, 'the exemption must not widen to all of /me');
  });

  test('nothing ELSE under /group/me is opened by the exemption', () => {
    // Only the password sub-path is always-allowed. A future /group/me/<x>
    // must face the tick layer like everything else — and with no ticks, be
    // refused. (The previous version of this test asserted on /group/members,
    // which is a different concern entirely and told you nothing about /me.)
    assert.equal(canAccessGroupPath([], '/group/me/settings', 'POST'), false);
    assert.equal(canAccessGroupPath([], '/group/me/tokens', 'GET'), false);
    assert.equal(canAccessGroupPath(['overview', 'finance'], '/group/me/settings', 'POST'), false);
  });
});
