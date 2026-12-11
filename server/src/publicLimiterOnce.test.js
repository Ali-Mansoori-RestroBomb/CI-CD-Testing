// PERF-010: the public limiter was mounted in front of each of the four
// /api/v1/public routers, so a request that fell through to a later router was
// counted once per mount — diners on one restaurant's Wi-Fi hit 429 at a
// quarter of the intended rate. A path none of the routers match walks past all
// four mounts, so it shows the multiplier directly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

test('one /api/v1/public request consumes exactly one rate-limit token', async () => {
  process.env.PAYMENT_ENCRYPTION_KEY ||= 'a'.repeat(64);
  process.env.JWT_SECRET ||= 'test-secret-at-least-32-characters-long';
  const { default: app } = await import('./app.js');
  const path = '/api/v1/public/__perf010-unmatched__';
  const a = await request(app).get(path);
  const b = await request(app).get(path);
  const remA = Number(a.headers['ratelimit-remaining']);
  const remB = Number(b.headers['ratelimit-remaining']);
  assert.ok(Number.isFinite(remA) && Number.isFinite(remB), 'limiter headers present');
  assert.equal(remA - remB, 1, `second request consumed ${remA - remB} tokens`);
});
