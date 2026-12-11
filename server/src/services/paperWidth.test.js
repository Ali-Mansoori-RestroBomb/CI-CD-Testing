// Paper width (#17). Every receipt was hardcoded to 32 columns, so an 80mm
// printer produced a bill two-thirds the width of its paper.
//
// Tested through the real builders rather than the helpers alone: the bug this
// guards against is a helper being widened while a call site still passes the
// old constant, which unit-testing the helper in isolation would not catch.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { escPosOrderBody, receiptCols, PRINTER_DOTS } from './printer.service.js';

const ORDER = {
  orderNumber: 'ORD-1', createdAt: new Date(), orderType: 'counter',
  total: 200, subtotal: 190,
  items: [{ name: 'Cold Coffee', quantity: 2, price: 95 }],
};

const store = (paperWidth) => ({
  name: 'Test Cafe',
  settings: { gstRatePercent: 5, ...(paperWidth ? { paperWidth } : {}) },
});

/** Longest printable line, ignoring ESC/POS control bytes. */
function widestLine(buf) {
  const txt = buf.toString('binary')
    .replace(/\x1d\x28\x6b[\s\S]*?\x1d\x28\x6b\x03\x00\x31\x51\x30/g, '')
    .replace(/\x1b[!aE][\s\S]/g, '')
    .replace(/\x1d[BvV][\s\S]/g, '')
    .replace(/\x1b@/g, '');
  return Math.max(...txt.split('\n').map((l) => l.length));
}

describe('receiptCols', () => {
  test('58mm is 32 columns', () => assert.equal(receiptCols({ settings: { paperWidth: 58 } }), 32));
  test('80mm is 48 columns', () => assert.equal(receiptCols({ settings: { paperWidth: 80 } }), 48));

  test('defaults to 32 when unset — preserves every existing store exactly', () => {
    assert.equal(receiptCols({ settings: {} }), 32);
    assert.equal(receiptCols({}), 32);
    assert.equal(receiptCols(undefined), 32);
  });

  test('an unknown width falls back to 32 rather than producing a broken layout', () => {
    assert.equal(receiptCols({ settings: { paperWidth: 999 } }), 32);
  });
});

describe('PRINTER_DOTS', () => {
  test('maps mm to printable dots for the logo raster', () => {
    assert.equal(PRINTER_DOTS[58], 384);
    assert.equal(PRINTER_DOTS[80], 576);
  });

  test('both are multiples of 8 — GS v 0 addresses whole bytes', () => {
    assert.equal(PRINTER_DOTS[58] % 8, 0);
    assert.equal(PRINTER_DOTS[80] % 8, 0);
  });
});

describe('escPosOrderBody honours the width end to end', () => {
  test('a 58mm bill stays within 32 columns', () => {
    assert.ok(widestLine(escPosOrderBody(ORDER, store(58))) <= 32);
  });

  test('an 80mm bill uses the full 48 columns', () => {
    const w = widestLine(escPosOrderBody(ORDER, store(80)));
    assert.ok(w > 32, `80mm bill should exceed 32 cols, got ${w}`);
    assert.ok(w <= 48, `80mm bill must not exceed 48 cols, got ${w}`);
  });

  test('an unset width is byte-identical to an explicit 58 — no silent reflow', () => {
    // Existing stores have no paperWidth. Their receipts must not change at all.
    assert.deepEqual(escPosOrderBody(ORDER, store()), escPosOrderBody(ORDER, store(58)));
  });

  test('separator rules span the paper on both sizes', () => {
    assert.ok(escPosOrderBody(ORDER, store(58)).toString('binary').includes('-'.repeat(32)));
    assert.ok(escPosOrderBody(ORDER, store(80)).toString('binary').includes('-'.repeat(48)));
  });

  test('totals stay right-aligned to the paper edge at 80mm', () => {
    const txt = escPosOrderBody(ORDER, store(80)).toString('binary');
    const line = txt.split('\n').find((l) => l.includes('GRAND TOTAL'));
    assert.ok(line, 'GRAND TOTAL line missing');
    assert.equal(line.replace(/\x1b[!aE][\s\S]/g, '').length, 48);
  });
});
