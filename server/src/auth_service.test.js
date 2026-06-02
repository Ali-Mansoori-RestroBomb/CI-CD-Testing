import { test } from 'node:test';
import assert from 'node:assert';
import { assertSecretStrength, DEFAULT_JWT_EXPIRY } from './services/auth.service.js';

test('rejects short secrets, accepts strong', () => {
  assert.throws(() => assertSecretStrength('short'));
  assert.throws(() => assertSecretStrength(undefined));
  assert.doesNotThrow(() => assertSecretStrength('x'.repeat(32)));
});
test('default expiry is shorter than 7d', () => {
  assert.ok(['24h', '12h', '1h'].includes(DEFAULT_JWT_EXPIRY));
});
