import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBill, SHARED_VECTORS } from './billCompute.js';

test('shared vectors (the client billMath must agree with these)', () => {
  for (const v of SHARED_VECTORS) {
    const { lines: [l] } = buildBill({ lines: [v.input], taxMode: v.taxMode });
    for (const [k, want] of Object.entries(v.expect)) assert.equal(l[k], want, `${JSON.stringify(v.input)} ${k}`);
  }
});

test('stockQty = billedQty × packSize (or × 1 with no pack size)', () => {
  const { lines } = buildBill({ taxMode: 'intra', lines: [
    { billedQty: 2, packSize: 12, unitPrice: 600, gstRatePercent: 5 },
    { billedQty: 2.5, unitPrice: 40, gstRatePercent: 0 },
    { billedQty: 3, packSize: 0.2, unitPrice: 90, gstRatePercent: 5 },
  ] });
  assert.deepEqual(lines.map((l) => l.stockQty), [24, 2.5, 0.6]);
});

test('ignored lines are taxed and totalled but carry no stock', () => {
  const { lines, totals } = buildBill({ taxMode: 'intra', lines: [
    { billedQty: 1, unitPrice: 100, gstRatePercent: 5 },
    { description: 'Delivery fee', billedQty: 1, unitPrice: 30, gstRatePercent: 18, match: { status: 'ignored' } },
  ] });
  assert.equal(lines[1].stockQty, 0);
  assert.equal(totals.taxable, 130);
  assert.equal(totals.grandTotal, 140); // 105 + 35.40 = 140.40 → 140
});

test('a printed total off by more than ₹1 is a check, never a correction', () => {
  const { lines, totals, checks } = buildBill({
    taxMode: 'intra', billedGrandTotal: 250,
    lines: [{ description: 'Paneer', billedQty: 2, unitPrice: 100, gstRatePercent: 5, billedLineTotal: 230 }],
  });
  assert.equal(lines[0].lineTotal, 210);
  assert.equal(lines[0].billedLineTotal, 230);
  assert.equal(totals.grandTotal, 210);
  assert.equal(totals.billedGrandTotal, 250);
  assert.deepEqual(checks, [
    'Line 1 (Paneer): the bill says ₹230.00, the items add up to ₹210.00',
    'The bill total says ₹250.00, the lines add up to ₹210.00',
  ]);
  // Within ₹1 is fine.
  assert.deepEqual(buildBill({ taxMode: 'intra', billedGrandTotal: 210.9, lines: [{ billedQty: 2, unitPrice: 100, gstRatePercent: 5 }] }).checks, []);
});

test('bad input names the line', () => {
  assert.throws(() => buildBill({ taxMode: 'intra', lines: [{ billedQty: 1, unitPrice: 1 }, { billedQty: 1.0001, unitPrice: 1 }] }),
    (e) => e.status === 400 && e.message === 'Line 2: Quantity can have at most 3 decimals');
  assert.throws(() => buildBill({ taxMode: 'intra', lines: [{ billedQty: 1, unitPrice: 1, gstRatePercent: 7 }] }), /Line 1: GST rate must be one of/);
  assert.throws(() => buildBill({ taxMode: 'intra', lines: [{ billedQty: 1, unitPrice: 1, packSize: -1 }] }), /Line 1: pack size cannot be negative/);
  assert.throws(() => buildBill({ taxMode: 'bogus', lines: [] }), /Unknown tax mode/);
  assert.throws(() => buildBill({ taxMode: 'intra', lines: [{ billedQty: 1, unitPrice: 1, packSize: 'abc' }] }), /Line 1: pack size must be a number/);
  assert.throws(() => buildBill({ taxMode: 'intra', lines: [{ billedQty: 1, unitPrice: 1, billedLineTotal: 'x' }] }), /Line 1: printed total must be a number/);
  assert.throws(() => buildBill({ taxMode: 'intra', billedGrandTotal: 'x', lines: [] }), (e) => e.status === 400 && e.message === 'The bill total must be a number');
});

test('null GST rate is taxed at 0 but kept null on the line', () => {
  const { lines } = buildBill({ taxMode: 'intra', lines: [{ billedQty: 1, unitPrice: 10, gstRatePercent: null }] });
  assert.equal(lines[0].gstRatePercent, null);
  assert.equal(lines[0].cgst, 0);
});
