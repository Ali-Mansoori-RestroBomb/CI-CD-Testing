import { test } from 'node:test';
import assert from 'node:assert';
import { resolveTrustProxy } from './trust_proxy.js';

test('defaults to 1 hop when unset (preserves current behavior)', () => {
  assert.equal(resolveTrustProxy({}), 1);
});
test('reads integer hop count from TRUST_PROXY_HOPS', () => {
  assert.equal(resolveTrustProxy({ TRUST_PROXY_HOPS: '2' }), 2);
  assert.equal(resolveTrustProxy({ TRUST_PROXY_HOPS: '0' }), 0);  // 0 = trust nothing (direct)
});
test('supports loopback preset and explicit false', () => {
  assert.equal(resolveTrustProxy({ TRUST_PROXY_HOPS: 'loopback' }), 'loopback');
  assert.equal(resolveTrustProxy({ TRUST_PROXY_HOPS: 'false' }), false);
});
test('ignores garbage, falls back to 1', () => {
  assert.equal(resolveTrustProxy({ TRUST_PROXY_HOPS: 'banana' }), 1);
});
