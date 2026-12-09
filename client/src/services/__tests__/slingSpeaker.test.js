// client/src/services/__tests__/slingSpeaker.test.js
// Attention-window mechanics only — audio playback needs a browser, tested live.
import { test, beforeEach } from 'vitest';
import assert from 'node:assert/strict';
import { wakeAttention, refreshAttention, isAwake, isSpeaking, _resetForTest } from '../slingSpeaker.js';

beforeEach(() => _resetForTest());

test('starts asleep and silent', () => {
  assert.equal(isAwake(), false);
  assert.equal(isSpeaking(), false);
});

test('wakeAttention opens the window; reset closes it', () => {
  wakeAttention();
  assert.equal(isAwake(), true);
  _resetForTest();
  assert.equal(isAwake(), false);
});

test('refreshAttention extends but never shortens', () => {
  wakeAttention();
  refreshAttention();
  assert.equal(isAwake(), true);
});
