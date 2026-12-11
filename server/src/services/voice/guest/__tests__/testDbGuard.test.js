import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assertTestDatabase } from '../testDbGuard.js';

describe('F6 — guest-assist can only be switched on in the test database', () => {
  it('passes on restrobomb_test with USE_DEV_DB=1', () => {
    assert.doesNotThrow(() => assertTestDatabase({ env: { USE_DEV_DB: '1' }, dbName: 'restrobomb_test' }));
  });
  it('refuses without USE_DEV_DB=1', () => {
    assert.throws(() => assertTestDatabase({ env: {}, dbName: 'restrobomb_test' }), /^Error: guest-assist:/);
  });
  it('refuses any other database, even with USE_DEV_DB=1', () => {
    assert.throws(() => assertTestDatabase({ env: { USE_DEV_DB: '1' }, dbName: 'restrobomb' }), /guest-assist:/);
  });
  it('refuses before connecting when dbName is not known yet', () => {
    assert.throws(() => assertTestDatabase({ env: {} }), /guest-assist:/);
    assert.doesNotThrow(() => assertTestDatabase({ env: { USE_DEV_DB: '1' } }));
  });
});
