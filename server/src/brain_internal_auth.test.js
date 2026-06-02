import { test } from 'node:test';
import assert from 'node:assert';
import { secretsMatch } from './controllers/brain.internal.controller.js';

test('matches equal secrets, rejects others, handles undefined', () => {
  assert.equal(secretsMatch('abc123', 'abc123'), true);
  assert.equal(secretsMatch('abc123', 'abc124'), false);
  assert.equal(secretsMatch('', 'abc'), false);
  assert.equal(secretsMatch(undefined, 'abc'), false);
  assert.equal(secretsMatch('abc', undefined), false);
  assert.equal(secretsMatch('abc', 'abcd'), false);   // different lengths
});
