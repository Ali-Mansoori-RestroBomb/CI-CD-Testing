// B11 (#229): the dark week's safety valve.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  darkWeekNumber, inDarkWeek, assertDarkWeekSane, routeForDarkWeek, DARK_WEEK_ENV,
} from '../darkWeek.js';

const env = (v) => (v === undefined ? {} : { [DARK_WEEK_ENV]: v });
const send = (over = {}) => ({
  instanceKey: 'platform', restaurantId: 'r1', to: '9876543210', kind: 'text',
  payload: { text: 'Aaj 7 party chali gayi.' }, ...over,
});

describe('darkWeekNumber', () => {
  test('off when the variable is not set', () => {
    assert.equal(darkWeekNumber(env()), null);
    assert.equal(darkWeekNumber(env('')), null);
    assert.equal(inDarkWeek(env()), false);
  });

  test('on, however the number was typed', () => {
    for (const raw of ['9123456789', '+91 91234 56789', '91 91234-56789', '09123456789']) {
      assert.equal(darkWeekNumber(env(raw)), '919123456789', raw);
      assert.equal(inDarkWeek(env(raw)), true, raw);
    }
  });

  test('a typo is not a number', () => {
    for (const raw of ['yes', '123', 'true', '98765']) {
      assert.equal(darkWeekNumber(env(raw)), null, raw);
    }
  });
});

describe('assertDarkWeekSane', () => {
  test('unset is fine — the week is simply not running', () => {
    assert.equal(assertDarkWeekSane(env()), null);
  });

  test('a real number is returned', () => {
    assert.equal(assertDarkWeekSane(env('+91 91234 56789')), '919123456789');
  });

  test('a TYPO throws, because the quiet failure is the dangerous one', () => {
    // Set to "true", darkWeekNumber returns null and every message goes to its
    // real recipient — the exact outcome the week exists to prevent, with no
    // symptom until somebody's owner gets a WhatsApp.
    assert.throws(() => assertDarkWeekSane(env('true')), /not a phone number/);
    assert.throws(() => assertDarkWeekSane(env('98765')), /not a phone number/);
  });
});

describe('routeForDarkWeek', () => {
  const E = env('9123456789');

  test('off: the send is handed back untouched, same object shape', () => {
    const s = send();
    assert.deepEqual(routeForDarkWeek(s, {}, { env: env(), log: () => {} }), s);
  });

  test('on: every message goes to the one number', () => {
    const out = routeForDarkWeek(send(), { role: 'owner' }, { env: E, log: () => {} });
    assert.equal(out.to, '919123456789');
  });

  test('and says who it was really for, including the number it would have gone to', () => {
    const out = routeForDarkWeek(
      send({ to: '+91 98765 43210' }),
      { role: 'manager', restaurantName: 'Sip & Kush' },
      { env: E, log: () => {} },
    );
    assert.match(out.payload.text, /^\[DARK WEEK — Sip & Kush · manager · to 919876543210\]/);
    assert.match(out.payload.text, /Aaj 7 party chali gayi\./, 'the real message is still underneath');
  });

  test('nothing else about the send is changed', () => {
    const out = routeForDarkWeek(send({ allowQuietHours: true }), {}, { env: E, log: () => {} });
    assert.equal(out.instanceKey, 'platform');
    assert.equal(out.kind, 'text');
    assert.equal(out.allowQuietHours, true, 'when Chotu decided to send is part of what is under test');
  });

  test('every diversion is logged, with both numbers', () => {
    const lines = [];
    routeForDarkWeek(send(), { role: 'owner' }, { env: E, log: (...a) => lines.push(a.join(' ')) });
    assert.equal(lines.length, 1);
    const row = JSON.parse(lines[0].slice('[chotu-dark-week] '.length));
    assert.equal(row.divertedFrom, '919876543210');
    assert.equal(row.to, '919123456789');
  });

  test('an empty message body does not become "undefined"', () => {
    const out = routeForDarkWeek(send({ payload: {} }), {}, { env: E, log: () => {} });
    assert.ok(!/undefined/.test(out.payload.text));
  });
});
