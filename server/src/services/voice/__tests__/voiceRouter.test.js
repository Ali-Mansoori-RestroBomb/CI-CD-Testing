import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { routeUtterance } from '../voiceRouter.js';

describe('routeUtterance (command vs Ask-Sling question)', () => {
  it('routes a wake-word question to the brain', () => {
    assert.deepEqual(routeUtterance('Sling, kya slow chal raha hai?'), { kind: 'question', question: 'kya slow chal raha hai' });
  });
  it('treats a command after the wake word as a command', () => {
    assert.deepEqual(routeUtterance('sling next'), { kind: 'command', intent: 'next' });
  });
  it('matches a bare command with no wake word', () => {
    assert.deepEqual(routeUtterance('ho gaya'), { kind: 'command', intent: 'done' });
  });
  it('treats a lone wake word as wake (awaiting more)', () => {
    assert.deepEqual(routeUtterance('sling'), { kind: 'wake' });
  });
  it('marks non-command non-wake speech as unknown', () => {
    assert.deepEqual(routeUtterance('kya scene hai'), { kind: 'unknown', text: 'kya scene hai' });
  });
  it('returns none for empty input', () => {
    assert.deepEqual(routeUtterance(''), { kind: 'none' });
  });
});

import { test } from 'node:test';

test('router passes surface through to grammar (floor add_item)', () => {
  const r = routeUtterance('do cappuccino', { surface: 'floor' });
  assert.equal(r.kind, 'command');
  assert.equal(r.intent, 'add_item');
  assert.equal(r.qty, 2);
  assert.equal(r.itemPhrase, 'cappuccino');
});

test('router default surface is kitchen (back-compat)', () => {
  const r = routeUtterance('ho gaya');
  assert.equal(r.kind, 'command');
  assert.equal(r.intent, 'done');
});

test('floor unmatched-but-parseable speech becomes add_item, not unknown', () => {
  assert.equal(routeUtterance('paneer tikka', { surface: 'floor' }).intent, 'add_item');
});
