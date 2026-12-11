import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateDynoToken, decryptDynoToken, getDynoTokenKey } from './dynoToken.js';

const TEST_KEY = 'a'.repeat(64); // 32 bytes hex

test('generateDynoToken returns base64url token + 32-hex secret', () => {
  process.env.PAYMENT_ENCRYPTION_KEY = TEST_KEY;
  const restaurantId = '507f1f77bcf86cd799439011';
  const { token, sec } = generateDynoToken({ restaurantId });
  assert.equal(typeof token, 'string');
  assert.match(token, /^[A-Za-z0-9_-]+$/, 'token is base64url');
  assert.equal(sec.length, 32);
  assert.match(sec, /^[0-9a-f]+$/);
});

test('decryptDynoToken round-trips', () => {
  process.env.PAYMENT_ENCRYPTION_KEY = TEST_KEY;
  const restaurantId = '507f1f77bcf86cd799439011';
  const { token, sec } = generateDynoToken({ restaurantId });
  const claims = decryptDynoToken(token);
  assert.equal(claims.rid, restaurantId);
  assert.equal(claims.sec, sec);
});

test('decryptDynoToken throws on tampered ciphertext', () => {
  process.env.PAYMENT_ENCRYPTION_KEY = TEST_KEY;
  const { token } = generateDynoToken({ restaurantId: 'x' });
  const bad = token.slice(0, -1) + (token.slice(-1) === 'A' ? 'B' : 'A');
  assert.throws(() => decryptDynoToken(bad));
});

test('decryptDynoToken throws when key changes', () => {
  process.env.PAYMENT_ENCRYPTION_KEY = TEST_KEY;
  const { token } = generateDynoToken({ restaurantId: 'x' });
  process.env.PAYMENT_ENCRYPTION_KEY = 'b'.repeat(64);
  assert.throws(() => decryptDynoToken(token));
});

test('decryptDynoToken throws on garbage input', () => {
  process.env.PAYMENT_ENCRYPTION_KEY = TEST_KEY;
  assert.throws(() => decryptDynoToken('not-a-real-token'));
});

test('getDynoTokenKey throws if PAYMENT_ENCRYPTION_KEY missing or wrong length', () => {
  delete process.env.PAYMENT_ENCRYPTION_KEY;
  assert.throws(() => getDynoTokenKey(), /PAYMENT_ENCRYPTION_KEY/);
  process.env.PAYMENT_ENCRYPTION_KEY = 'tooshort';
  assert.throws(() => getDynoTokenKey(), /PAYMENT_ENCRYPTION_KEY/);
});
