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

  test('it is mapped, so the drift guard does not report it as an orphan', () => {
    // groupModuleForPath resolves by the segment after /group/, which here is
    // "me" — a segment that maps to no module. Without the ALWAYS_ALLOWED
    // entry this route would fail the build.
    assert.notEqual(groupModuleForPath('/group/me/password'), undefined);
  });

  test('it does not accidentally open the rest of /group/me', () => {
    // Only the password sub-path is exempt; nothing else under /me gains cover.
    assert.equal(canAccessGroupPath([], '/group/members', 'GET'), false);
  });
});
