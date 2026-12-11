// #267 improve 1 — when speech over Chotu is a captain cutting in, and when it is his echo.
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { isBargeIn, echoShare } from '../bargeIn.js';

const SAID = 'Table 4 pe 2 Cappuccino aur 1 Sandwich hai. Total 540 rupees.';

test('addressed to Chotu always interrupts, whatever he was saying', () => {
  assert.equal(isBargeIn({ transcript: 'Chotu table 5 ka order le', action: { action: 'none' }, spokenText: SAID }), true);
});

test('an understood new command interrupts', () => {
  assert.equal(isBargeIn({ transcript: 'do masala chai add karo', action: { action: 'add_line' }, spokenText: SAID }), true);
});

test('Chotu hearing his own line is not an interruption, even if it parses as a command', () => {
  assert.equal(isBargeIn({ transcript: 'table 4 pe 2 cappuccino aur 1 sandwich', action: { action: 'add_multi' }, spokenText: SAID }), false);
});

test('an echo that is only partly his still counts as his (no re-add loop)', () => {
  assert.equal(isBargeIn({ transcript: 'cappuccino aur pastry', action: { action: 'add_multi' }, spokenText: SAID }), false);
});

test('noise and not-understood speech never cut him off', () => {
  assert.equal(isBargeIn({ transcript: '', action: { action: 'add_line' }, spokenText: SAID }), false);
  assert.equal(isBargeIn({ transcript: 'arre yaar', action: { action: 'none' }, spokenText: SAID }), false);
  assert.equal(isBargeIn({ transcript: 'kuch bhi', action: { action: 'clarify' }, spokenText: SAID }), false);
});

test('echoShare ignores glue words', () => {
  assert.equal(echoShare('ka hai pe', SAID), 0);
  assert.equal(echoShare('cappuccino sandwich', SAID), 1);
});
