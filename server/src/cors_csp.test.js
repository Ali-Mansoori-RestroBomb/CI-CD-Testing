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

test('PWA_DOMAIN opts in to multi-tenant subdomain wildcard (every restaurant PWA), securely', () => {
  const env = { NODE_ENV: 'production', PWA_DOMAIN: 'restrobomb.com' };
  // any restaurant subdomain + the apex are allowed
  assert.equal(isAllowedOrigin('https://joes-pizza.restrobomb.com', env), true);
  assert.equal(isAllowedOrigin('https://any-slug.restrobomb.com', env), true);
  assert.equal(isAllowedOrigin('https://restrobomb.com', env), true);
  // but NOT look-alikes or hijacks
  assert.equal(isAllowedOrigin('https://evilrestrobomb.com', env), false);       // no dot boundary
  assert.equal(isAllowedOrigin('https://restrobomb.com.evil.com', env), false);  // suffix trick
  assert.equal(isAllowedOrigin('https://attacker.com', env), false);
  // prod is https-only; http subdomain rejected
  assert.equal(isAllowedOrigin('http://joes-pizza.restrobomb.com', env), false);
  // malformed / credentialed origins rejected
  assert.equal(isAllowedOrigin('not-a-url', env), false);
  assert.equal(isAllowedOrigin('https://user:pass@x.restrobomb.com', env), false);
});

test('PWA_DOMAIN is a SINGLE base domain (qr.service uses it); fixed origins go in the allowlist', () => {
  const env = {
    NODE_ENV: 'production',
    ALLOWED_ORIGINS: 'https://app.restrofinder.com',   // fixed finder origin → explicit
    PWA_DOMAIN: 'restrobomb.com',                       // single wildcard base domain
  };
  assert.equal(isAllowedOrigin('https://app.restrofinder.com', env), true);   // explicit
  assert.equal(isAllowedOrigin('https://joes.restrobomb.com', env), true);    // wildcard subdomain
  assert.equal(isAllowedOrigin('https://x.restrofinder.com', env), false);    // NOT the wildcard base, not listed
  assert.equal(isAllowedOrigin('https://x.someoneelse.com', env), false);
});

test('a comma in PWA_DOMAIN is NOT split — it safely matches nothing (must stay a single domain)', () => {
  const env = { NODE_ENV: 'production', PWA_DOMAIN: 'restrobomb.com,restrofinder.com' };
  assert.equal(isAllowedOrigin('https://joes.restrobomb.com', env), false);   // misconfigured → wildcard off (fail-safe)
});

test('no PWA_DOMAIN → no subdomain trust (strict allowlist preserved)', () => {
  const env = { NODE_ENV: 'production', ALLOWED_ORIGINS: 'https://app.restrobomb.com' };
  assert.equal(isAllowedOrigin('https://app.restrobomb.com', env), true);
  assert.equal(isAllowedOrigin('https://other.restrobomb.com', env), false);  // wildcard OFF
});
