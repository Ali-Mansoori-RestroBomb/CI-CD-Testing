import { describe, it, expect } from 'vitest';
import { computeLine, computeBill } from '../billMath.js';

// Copied literally from server/src/services/v2/billCompute.js SHARED_VECTORS — keep in sync.
const SHARED_VECTORS = [
  { input: { billedQty: 1, unitPrice: 10.01, gstRatePercent: 5 }, taxMode: 'intra', expect: { taxableValue: 10.01, cgst: 0.25, sgst: 0.25, igst: 0, lineTotal: 10.51 } },
  { input: { billedQty: 1, unitPrice: 10.01, gstRatePercent: 5 }, taxMode: 'inter', expect: { taxableValue: 10.01, cgst: 0, sgst: 0, igst: 0.5, lineTotal: 10.51 } },
  { input: { billedQty: 2.5, unitPrice: 33.33, gstRatePercent: 0 }, taxMode: 'intra', expect: { taxableValue: 83.33, lineTotal: 83.33 } },
  { input: { billedQty: 3, unitPrice: 99.99, discount: 10, gstRatePercent: 18 }, taxMode: 'intra', expect: { taxableValue: 289.97, cgst: 26.1, sgst: 26.1, lineTotal: 342.17 } },
  { input: { billedQty: 1, unitPrice: 100, gstRatePercent: 18, cess: 12 }, taxMode: 'unregistered', expect: { taxableValue: 100, cgst: 0, igst: 0, cess: 0, lineTotal: 100 } },
  { input: { billedQty: 4, unitPrice: 12.5, gstRatePercent: 12 }, taxMode: 'inter', expect: { taxableValue: 50, igst: 6, lineTotal: 56 } },
];

describe('billMath matches the server', () => {
  it.each(SHARED_VECTORS)('$taxMode $input.billedQty × $input.unitPrice', ({ input, taxMode, expect: want }) => {
    const got = computeLine(input, taxMode);
    for (const [k, v] of Object.entries(want)) expect(got[k]).toBe(v);
  });

  it('totals round to whole rupees with a round-off; ignored lines count; blanks are zero', () => {
    const { totals, lines } = computeBill([
      { billedQty: 1, unitPrice: 100, gstRatePercent: 5, packSize: 12 },
      { billedQty: 1, unitPrice: 30, gstRatePercent: 18, match: { status: 'ignored' } },
      { billedQty: '', unitPrice: '' },
    ], 'intra');
    expect(lines.map((l) => l.stockQty)).toEqual([12, 0, 0]);
    expect(totals).toMatchObject({ taxable: 130, grandTotal: 140, roundOff: -0.4 });
  });
});
