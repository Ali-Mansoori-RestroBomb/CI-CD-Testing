// PERF-032: the table-session owner token is 32 random bytes. bcrypt (pure-JS
// bcryptjs, on the one event loop) bought nothing for a token that can't be
// brute-forced, and startTableSession paid it on EVERY QR scan — even when the
// hash was discarded because the table already had a session.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { hashOwnerToken, verifyOwnerToken } from './ownerToken.js';

describe('ownerToken', () => {
  const token = crypto.randomBytes(32).toString('hex');

  test('hash is a tagged sha256, deterministic, and never the token itself', () => {
    const h = hashOwnerToken(token);
    assert.match(h, /^sha256:[0-9a-f]{64}$/);
    assert.equal(h, hashOwnerToken(token));
    assert.ok(!h.includes(token));
  });

  test('verifies the right token and rejects a wrong one', async () => {
    const h = hashOwnerToken(token);
    assert.equal(await verifyOwnerToken(token, h), true);
    assert.equal(await verifyOwnerToken(crypto.randomBytes(32).toString('hex'), h), false);
  });

  test('sessions created before the change (bcrypt hashes) still verify', async () => {
    const legacy = await bcrypt.hash(token, 8);
    assert.equal(await verifyOwnerToken(token, legacy), true);
    assert.equal(await verifyOwnerToken('nope', legacy), false);
  });

  test('missing or malformed input is simply "not the owner"', async () => {
    assert.equal(await verifyOwnerToken(undefined, hashOwnerToken(token)), false);
    assert.equal(await verifyOwnerToken(token, undefined), false);
    assert.equal(await verifyOwnerToken(token, 'garbage'), false);
    assert.equal(await verifyOwnerToken(123, hashOwnerToken(token)), false);
  });
});
