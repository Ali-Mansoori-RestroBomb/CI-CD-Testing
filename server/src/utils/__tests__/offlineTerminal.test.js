import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { isTerminalOpError } from '../offlineTerminal.js';

describe('isTerminalOpError', () => {
  test('the failures actually seen in production are terminal', () => {
    // Straight from OfflineOpAudit: 23 stuck ops across four outlets.
    assert.equal(isTerminalOpError(new Error('No open session for this table')), true);
    assert.equal(isTerminalOpError(new Error('No matching document found for id "6a5a09c94494bde9ba62e802" version 0')), true);
    assert.equal(isTerminalOpError(new Error('Password required to cancel a settled order')), true);
  });

  test('mongoose payload errors are terminal', () => {
    const e = new Error('x'); e.name = 'VersionError';
    assert.equal(isTerminalOpError(e), true);
    const v = new Error('y'); v.name = 'ValidationError';
    assert.equal(isTerminalOpError(v), true);
  });

  test('infrastructure failures stay RETRYABLE — dropping one would lose a real order', () => {
    assert.equal(isTerminalOpError(new Error('connection timed out')), false);
    assert.equal(isTerminalOpError(new Error('socket hang up')), false);
    assert.equal(isTerminalOpError(new Error('ECONNRESET')), false);
    assert.equal(isTerminalOpError(new Error('Internal server error')), false);
  });

  test('an unrecognised error defaults to retryable', () => {
    // Deliberate bias: the attempt cap catches these, so an unknown error never
    // costs a sale on the first failure.
    assert.equal(isTerminalOpError(new Error('something we have never seen')), false);
    assert.equal(isTerminalOpError(null), false);
    assert.equal(isTerminalOpError(undefined), false);
  });
});
