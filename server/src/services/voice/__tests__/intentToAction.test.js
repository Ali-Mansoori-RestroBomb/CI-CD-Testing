import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { intentToAction } from '../intentToAction.js';

describe('intentToAction', () => {
  it('done marks the current order ready', () => {
    assert.deepEqual(intentToAction('done', { currentOrderId: 'o1' }), { action: 'mark_ready', orderId: 'o1' });
  });
  it('done with no current order is a no-op', () => {
    assert.deepEqual(intentToAction('done', {}), { action: 'none', reason: 'no_current_order' });
  });
  it('next/repeat drive the callout', () => {
    assert.deepEqual(intentToAction('next', {}), { action: 'callout_next' });
    assert.deepEqual(intentToAction('repeat', {}), { action: 'callout_repeat' });
  });
  it('hold holds the current order', () => {
    assert.deepEqual(intentToAction('hold', { currentOrderId: 'o1' }), { action: 'hold', orderId: 'o1' });
  });
  it('skip moves on', () => {
    assert.deepEqual(intentToAction('skip', {}), { action: 'skip' });
  });
  it('unknown intent is a no-op', () => {
    assert.deepEqual(intentToAction(null, {}), { action: 'none', reason: 'unrecognized' });
  });
});
