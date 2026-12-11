import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { guestWindowFor, GUEST_WINDOW_SEC } from '../guestWindow.js';

describe('F6 — the window the phone opens', () => {
  it('five minutes, for the table just opened', () => {
    assert.equal(GUEST_WINDOW_SEC, 300);
    assert.deepEqual(guestWindowFor({ enabled: true, table: 4 }), { table: 4, maxSec: 300 });
  });
  it('flag off or no table → no window', () => {
    assert.equal(guestWindowFor({ enabled: false, table: 4 }), null);
    assert.equal(guestWindowFor({ enabled: true, table: null }), null);
    assert.equal(guestWindowFor({ enabled: true, table: 0 }), null);
  });
});
