import { test, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';

import { verifyBuildToken } from './buildToken.middleware.js';

function fakeRes() {
  return {
    _status: 200, _body: undefined,
    status(s) { this._status = s; return this; },
    json(b) { this._body = b; return this; },
  };
}
const req = (token) => ({ get: (h) => (h.toLowerCase() === 'x-cms-build-token' ? token : undefined) });

describe('verifyBuildToken', () => {
  beforeEach(() => { process.env.CMS_BUILD_TOKEN = 'a-long-build-token-value'; });

  test('the right token passes through', () => {
    let called = false;
    const res = fakeRes();
    verifyBuildToken(req('a-long-build-token-value'), res, () => { called = true; });
    assert.equal(called, true);
  });

  test('a wrong token is 401', () => {
    const res = fakeRes();
    verifyBuildToken(req('nope'), res, () => assert.fail('should not have continued'));
    assert.equal(res._status, 401);
  });

  test('a missing token is 401', () => {
    const res = fakeRes();
    verifyBuildToken(req(undefined), res, () => assert.fail('should not have continued'));
    assert.equal(res._status, 401);
  });

  test('a token of a different length is rejected without throwing', () => {
    // timingSafeEqual throws on length mismatch; the middleware must not 500.
    const res = fakeRes();
    verifyBuildToken(req('short'), res, () => assert.fail('should not have continued'));
    assert.equal(res._status, 401);
  });

  test('a whitespace-only server token refuses everything, even that same whitespace', () => {
    // A quoted env value in Docker/k8s can arrive as "   ". Accepting it would
    // silently downgrade the secret to something trivially guessable.
    process.env.CMS_BUILD_TOKEN = '   ';
    const res = fakeRes();
    verifyBuildToken(req('   '), res, () => assert.fail('should not have continued'));
    assert.equal(res._status, 401);
  });

  test('an unset server token refuses everything rather than allowing everything', () => {
    delete process.env.CMS_BUILD_TOKEN;
    const res = fakeRes();
    verifyBuildToken(req('anything'), res, () => assert.fail('should not have continued'));
    assert.equal(res._status, 401);
  });
});
