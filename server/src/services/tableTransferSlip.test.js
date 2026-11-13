/**
 * The slip the kitchen gets when a seating moves table.
 *
 * La Tinns asked for it on 2026-11-13: without it the kitchen plates for a
 * table nobody is sitting at. They asked specifically for the dishes on it, so
 * a cook mid-service can match food to the new table without looking anything up.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildEscPosTableTransfer } from './printer.service.js';

const text = (buf) => new TextDecoder('latin1').decode(buf);
const rest = { name: 'La Tinns', settings: { timezone: 'Asia/Kolkata' } };

describe('buildEscPosTableTransfer', () => {
  test('names both tables, so the kitchen knows where the food goes', () => {
    const out = text(buildEscPosTableTransfer({ from: 4, to: 9, items: [{ name: 'Chai', quantity: 2 }] }, rest));
    assert.match(out, /TABLE MOVED/);
    assert.match(out, /FROM 4\s+TO 9/);
  });

  test('lists the dishes already ordered', () => {
    const out = text(buildEscPosTableTransfer({
      from: 1, to: 2,
      items: [{ name: 'Pasta Fresca', quantity: 1 }, { name: 'Cold Cafe', quantity: 3 }],
    }, rest));
    assert.match(out, /1 x Pasta Fresca/);
    assert.match(out, /3 x Cold Cafe/);
  });

  test('says plainly that nothing is to be cooked again', () => {
    // The whole risk of a slip that looks like a KOT is a second plate of food.
    const out = text(buildEscPosTableTransfer({ from: 1, to: 2, items: [{ name: 'Chai', quantity: 1 }] }, rest));
    assert.match(out, /do NOT cook again/i);
  });

  test('a table moved before anyone ordered says so, rather than looking empty', () => {
    const out = text(buildEscPosTableTransfer({ from: 7, to: 8, items: [] }, rest));
    assert.match(out, /No dishes on this table yet/);
  });

  test('drops the AC zone label here too', () => {
    const out = text(buildEscPosTableTransfer({
      from: 1, to: 2, items: [{ name: 'Chai', quantity: 1, variantKey: 'ac', variantLabel: 'AC' }],
    }, rest));
    assert.match(out, /1 x Chai/);
    assert.doesNotMatch(out, /\(AC\)/);
  });

  test('keeps a real size on the slip', () => {
    const out = text(buildEscPosTableTransfer({
      from: 1, to: 2, items: [{ name: 'Cold Cafe', quantity: 1, variantKey: 'large', variantLabel: 'Large' }],
    }, rest));
    assert.match(out, /\(Large\)/);
  });

  test('sends only printable ASCII to the printer', () => {
    const buf = buildEscPosTableTransfer({ from: 1, to: 2, items: [{ name: 'Chai', quantity: 1 }] }, rest);
    const body = text(buf).replace(/\x1b.|\x1d.|[\x00-\x1f]/g, '');
    assert.ok(!/[^\x20-\x7e]/.test(body), 'no byte outside printable ASCII');
  });

  test('survives a malformed move without throwing', () => {
    assert.doesNotThrow(() => buildEscPosTableTransfer({}, rest));
    assert.doesNotThrow(() => buildEscPosTableTransfer(null, rest));
  });
});
