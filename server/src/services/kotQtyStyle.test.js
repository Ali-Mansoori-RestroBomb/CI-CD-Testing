/**
 * KOT quantity punctuation — settings.kot.qtyStyle.
 *
 * Jalaram Kathiyawadi's house style writes "2. Fulka Roti Ghee" where every
 * other outlet writes "2x Fulka Roti Ghee". It is still the QUANTITY, not a line
 * number, so the numbers repeat down a dot ticket — "1." against every
 * single-portion line. The owner asked for it knowing that.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildEscPosKOT } from './kot.service.js';

const ORDER = {
  _id: 'o1', orderNumber: 'ORD-0146', tableNumber: 43, orderType: 'dine_in',
  createdAt: new Date('2026-08-23T17:20:01Z'),
  items: [
    { name: 'Sev Tameta', quantity: 1 },
    { name: 'Khichdi Kadhi', quantity: 1 },
    { name: 'Fulka Roti Ghee', quantity: 2 },
  ],
};
const rest = (qtyStyle) => ({
  name: 'Jalaram Kathiyawadi',
  settings: { paperWidth: 80, printerType: 'agent', timezone: 'Asia/Kolkata', kot: { enabled: true, ...(qtyStyle ? { qtyStyle } : {}) } },
});
/**
 * Drop ESC/POS mode sequences so an assertion sees the paper, not the protocol.
 *
 * Each command carries its own argument byte and they are NOT all small: item
 * names are printed double-height, which is `ESC ! 0x10`, so a regex that only
 * consumed 0x00-0x08 left a stray 0x10 at the head of every item line — and an
 * anchored /^1\. / then matched nothing.
 */
const strip = (t) => t
  .replace(/\x1b@/g, '')
  .replace(/\x1b![\s\S]/g, '')
  .replace(/\x1ba[\s\S]/g, '')
  .replace(/\x1bE[\s\S]/g, '')
  .replace(/\x1d[VB][\s\S]/g, '');
const ticket = (qtyStyle) => strip(buildEscPosKOT(ORDER, rest(qtyStyle)).toString('latin1'));

describe('KOT quantity style', () => {
  test('dot style writes "1." and "2." — quantity, punctuated differently', () => {
    const t = ticket('dot');
    assert.match(t, /1\. Sev Tameta/);
    assert.match(t, /1\. Khichdi Kadhi/);
    assert.match(t, /2\. Fulka Roti Ghee/);
    assert.doesNotMatch(t, /\dx /);
  });

  test('the repeated "1." is expected — these are counts, not positions', () => {
    const t = ticket('dot');
    // Two single-portion lines, so "1." legitimately appears twice.
    assert.equal((t.match(/^1\. /gm) || []).length, 2);
  });

  test('default style is unchanged for every other outlet', () => {
    const t = ticket();
    assert.match(t, /1x Sev Tameta/);
    assert.match(t, /2x Fulka Roti Ghee/);
    assert.doesNotMatch(t, /\d\. /);
  });

  test('an explicit "x" behaves like the default', () => {
    assert.match(ticket('x'), /2x Fulka Roti Ghee/);
  });

  test('the quantity itself is never altered, only its punctuation', () => {
    for (const style of [undefined, 'x', 'dot']) {
      const t = ticket(style);
      assert.ok(/2[.x] Fulka Roti Ghee/.test(t), `qty 2 lost under style=${style}`);
    }
  });
});
