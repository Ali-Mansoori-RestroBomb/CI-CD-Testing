import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectWake } from '../wakeWord.js';

test('finds the wake word in the first three words, and strips the whole run', () => {
  assert.deepEqual(detectWake('Suno chotu, table 4 ka order le'), { wake: true, rest: 'table 4 ka order le' });
  assert.deepEqual(detectWake('Chhotu.'), { wake: true, rest: '' });
  assert.deepEqual(detectWake('haan boss chotu do naan'), { wake: true, rest: 'do naan' });
});
test('a mid-sentence "chotu" in chatter does not wake it', () => {
  assert.equal(detectWake('mera bhai kal bola chotu aayega').wake, false);
});
test('no speech is no wake', () => {
  assert.deepEqual(detectWake(''), { wake: false, rest: '' });
  assert.deepEqual(detectWake(null), { wake: false, rest: '' });
});
