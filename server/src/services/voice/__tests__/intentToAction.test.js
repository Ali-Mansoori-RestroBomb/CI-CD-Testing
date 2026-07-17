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

import { test } from 'node:test';

test('add_item with a resolved item → add_line', () => {
  const r = intentToAction('add_item', { qty: 2, resolved: { itemId: 'a1', name: 'Cappuccino', score: 1 } });
  assert.deepEqual(r, { action: 'add_line', itemId: 'a1', qty: 2 });
});

test('add_item with a miss → clarify (never a silent wrong item)', () => {
  const r = intentToAction('add_item', { qty: 1, resolved: { miss: true }, itemPhrase: 'biryani' });
  assert.equal(r.action, 'clarify');
  assert.equal(r.reason, 'unresolved_item');
});

test('settle is a money action → confirm_settle, not settle', () => {
  assert.equal(intentToAction('settle', {}).action, 'confirm_settle');
});

test('query_total → speak_total', () => {
  assert.equal(intentToAction('query_total', {}).action, 'speak_total');
});

test('kitchen done still maps to mark_ready (regression)', () => {
  assert.deepEqual(intentToAction('done', { currentOrderId: 'o1' }), { action: 'mark_ready', orderId: 'o1' });
});

test('settle carries an explicit method through confirm_settle', () => {
  assert.deepEqual(intentToAction('settle', { method: 'cash' }), { action: 'confirm_settle', method: 'cash' });
});
test('bare settle is confirm_settle with no method (client asks)', () => {
  assert.deepEqual(intentToAction('settle', {}), { action: 'confirm_settle' });
});
test('settle carries a table reference (spot-map settle)', () => {
  assert.deepEqual(intentToAction('settle', { table: 4 }), { action: 'confirm_settle', table: 4 });
  assert.deepEqual(intentToAction('settle', { method: 'cash', table: 4 }), { action: 'confirm_settle', method: 'cash', table: 4 });
});

test('cancel_order → cancel_order action', () => {
  assert.deepEqual(intentToAction('cancel_order', {}), { action: 'cancel_order' });
});
test('remove_item with target:last → remove_line target last (no itemId needed)', () => {
  assert.deepEqual(intentToAction('remove_item', { target: 'last' }), { action: 'remove_line', target: 'last' });
});
test('remove_item with a resolved item is unchanged (regression)', () => {
  assert.deepEqual(intentToAction('remove_item', { qty: 1, resolved: { itemId: 'a1', name: 'Chai' } }), { action: 'remove_line', itemId: 'a1', qty: 1 });
});

test('apply_offer → apply_offer action carrying the spoken phrase', () => {
  assert.deepEqual(intentToAction('apply_offer', { itemPhrase: 'flat 10' }), { action: 'apply_offer', phrase: 'flat 10' });
  assert.deepEqual(intentToAction('apply_offer', {}), { action: 'apply_offer', phrase: '' });
});

test('add_note → add_note action carrying itemPhrase + note', () => {
  assert.deepEqual(intentToAction('add_note', { itemPhrase: 'pizza', note: 'pyaaz mat daalo' }), { action: 'add_note', itemPhrase: 'pizza', note: 'pyaaz mat daalo' });
  assert.deepEqual(intentToAction('add_note', { note: 'kam teekha' }), { action: 'add_note', itemPhrase: '', note: 'kam teekha' });
});

test('set_quantity with a resolved item → set_qty', () => {
  assert.deepEqual(intentToAction('set_quantity', { qty: 3, itemPhrase: 'cappuccino', resolved: { itemId: 'a1', name: 'Cappuccino' } }), { action: 'set_qty', itemId: 'a1', qty: 3, resolvedName: 'Cappuccino' });
});
test('set_quantity with no item → set_qty on the last line', () => {
  assert.deepEqual(intentToAction('set_quantity', { qty: 1, itemPhrase: '' }), { action: 'set_qty', target: 'last', qty: 1 });
});
