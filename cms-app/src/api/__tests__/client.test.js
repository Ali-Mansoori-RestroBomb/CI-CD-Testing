import { describe, test, expect, vi } from 'vitest';
import { redirectOn401 } from '../client.js';

const at = (pathname) => ({ pathname, assign: vi.fn() });
const err = (status, url) => ({ response: status ? { status } : undefined, config: { url } });

describe('redirectOn401', () => {
  test('an expired session anywhere in the app goes to /login', () => {
    const loc = at('/pages/abc');
    redirectOn401(err(401, '/cms/pages/abc'), loc);
    expect(loc.assign).toHaveBeenCalledWith('/login');
  });

  test('a wrong password on sign-in is an answer, not an expired session', () => {
    const loc = at('/login');
    redirectOn401(err(401, '/cms/auth/login'), loc);
    expect(loc.assign).not.toHaveBeenCalled();
  });

  test('the session probe on load is an answer too', () => {
    const loc = at('/pages');
    redirectOn401(err(401, '/cms/auth/me'), loc);
    expect(loc.assign).not.toHaveBeenCalled();
  });

  test('a wrong current password on change-password is an answer', () => {
    const loc = at('/change-password');
    redirectOn401(err(401, '/cms/auth/password'), loc);
    expect(loc.assign).not.toHaveBeenCalled();
  });

  test('never loops on the login page itself', () => {
    const loc = at('/login');
    redirectOn401(err(401, '/cms/pages'), loc);
    expect(loc.assign).not.toHaveBeenCalled();
  });

  test('other failures are left to the caller', () => {
    const loc = at('/pages');
    redirectOn401(err(403, '/cms/pages'), loc);
    redirectOn401(err(undefined, '/cms/pages'), loc);
    expect(loc.assign).not.toHaveBeenCalled();
  });
});
