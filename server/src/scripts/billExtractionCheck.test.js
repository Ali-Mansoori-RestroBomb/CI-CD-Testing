import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreBill } from './bill-extraction-check.js';

test('scores lines in order and the grand total', () => {
  const expected = { lines: [{ description: 'Milk', qty: 2, rate: 600, gstRate: 5 }, { description: 'Onion', qty: 5, rate: 30, gstRate: 0 }], grandTotal: 1410 };
  const actual = { lines: [{ qty: 2, rate: 600, gstRate: 5 }, { qty: 5, rate: 31, gstRate: 0 }], totals: { grandTotal: 1410 } };
  assert.deepEqual(scoreBill(expected, actual), { lines: 2, linesRight: 1, totalRight: true, misses: ['Onion: rate 31 ≠ 30'] });
  const short = scoreBill(expected, { lines: [{ qty: 2, rate: 600, gstRate: 5 }], totals: { grandTotal: 1 } });
  assert.deepEqual([short.linesRight, short.totalRight, short.misses], [1, false, ['Onion: missing', 'total 1 ≠ 1410']]);
});
