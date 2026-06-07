/**
 * cors_csp.test.js — TDD for the explicit CORS origin allowlist (P1 security fix).
 *
 * Imports ONLY cors_origin.js (pure helper, zero side effects — no HTTP server,
 * no Mongo connection, no dotenv loading beyond what the helper reads from its `env`
 * argument).
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { isAllowedOrigin } from './cors_origin.js';

test('explicit allowlist, not blanket wildcard', () => {
  const env = { ALLOWED_ORIGINS: 'https://finder.restrobomb.com,https://app.restrobomb.com', NODE_ENV: 'production' };
  assert.equal(isAllowedOrigin('https://finder.restrobomb.com', env), true);
  assert.equal(isAllowedOrigin('https://app.restrobomb.com', env), true);
  assert.equal(isAllowedOrigin('https://evil.restrobomb.com', env), false);  // arbitrary subdomain rejected
  assert.equal(isAllowedOrigin('https://attacker.com', env), false);
});

test('dev allows localhost:517x but prod does not', () => {
  assert.equal(isAllowedOrigin('http://localhost:5173', { NODE_ENV: 'development' }), true);
  assert.equal(isAllowedOrigin('http://localhost:5173', { NODE_ENV: 'production', ALLOWED_ORIGINS: 'https://x.com' }), false);
});

test('falls back to CLIENT_URL/PWA_URL/FINDER_URL when ALLOWED_ORIGINS unset (preserves current behavior)', () => {
  const env = { NODE_ENV: 'production', CLIENT_URL: 'https://dash.restrobomb.com', PWA_URL: 'https://order.restrobomb.com' };
  assert.equal(isAllowedOrigin('https://dash.restrobomb.com', env), true);
  assert.equal(isAllowedOrigin('https://order.restrobomb.com', env), true);
  assert.equal(isAllowedOrigin('https://nope.com', env), false);
});
