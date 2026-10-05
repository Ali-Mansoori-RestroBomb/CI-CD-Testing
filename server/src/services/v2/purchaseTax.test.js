import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normaliseGstin, isValidGstin, stateCodeFromGstin, taxModeFor,
  computeLine, computeTotals, landedCostPerStockUnit,
} from './purchaseTax.js';

const MH = '27AAACZ1234A1Z5';
const KA = '29AAACZ1234A1Z1';

test('GSTIN is trimmed and uppercased before validation; state is the first two digits', () => {
  assert.equal(normaliseGstin(' 27aaacz1234a1z5 '), MH);
  assert.equal(isValidGstin(' 27aaacz1234a1z5 '), true);
  assert.equal(isValidGstin('27AAACZ1234A1X5'), false); // 14th char must be Z
  assert.equal(isValidGstin(''), false);
  assert.equal(stateCodeFromGstin(MH), '27');
  assert.equal(stateCodeFromGstin('nonsense'), null);
});

test('tax mode: same state → intra, different → inter, no supplier GSTIN → unregistered', () => {
  assert.equal(taxModeFor({ supplierGstin: MH, restaurantGstin: '27BBBBB1234B1Z9' }), 'intra');
  assert.equal(taxModeFor({ supplierGstin: KA, restaurantGstin: MH }), 'inter');
  assert.equal(taxModeFor({ supplierGstin: KA, restaurantStateCode: '29' }), 'intra');
  assert.equal(taxModeFor({ supplierGstin: '', restaurantGstin: MH }), 'unregistered');
  assert.equal(taxModeFor({ supplierGstin: KA }), 'intra', 'restaurant state unknown → intra');
});

test('intra-state line splits GST into equal CGST and SGST', () => {
  const l = computeLine({ qty: 2, unitPrice: 500, gstRatePercent: 5 }, 'intra');
  assert.deepEqual(l, { taxableValue: 1000, cgst: 25, sgst: 25, igst: 0, cess: 0, lineTotal: 1050 });
});

test('inter-state line charges IGST only', () => {
  const l = computeLine({ qty: 2, unitPrice: 500, gstRatePercent: 5 }, 'inter');
  assert.deepEqual(l, { taxableValue: 1000, cgst: 0, sgst: 0, igst: 50, cess: 0, lineTotal: 1050 });
});

test('odd-paise GST: CGST + SGST stay within 1 paisa of IGST', () => {
  const intra = computeLine({ qty: 1, unitPrice: 10.01, gstRatePercent: 5 }, 'intra');
  const inter = computeLine({ qty: 1, unitPrice: 10.01, gstRatePercent: 5 }, 'inter');
  assert.ok(Math.abs(intra.cgst + intra.sgst - inter.igst) <= 0.01, JSON.stringify({ intra, inter }));
});

test('discount reduces the taxable value; unregistered supplier charges no GST; exempt rate is 0', () => {
  assert.equal(computeLine({ qty: 10, unitPrice: 40, discount: 25, gstRatePercent: 5 }, 'intra').taxableValue, 375);
  const u = computeLine({ qty: 1, unitPrice: 100, gstRatePercent: 18 }, 'unregistered');
  assert.deepEqual([u.cgst, u.sgst, u.igst, u.lineTotal], [0, 0, 0, 100]);
  assert.equal(computeLine({ qty: 5, unitPrice: 30, gstRatePercent: 0 }, 'intra').lineTotal, 150);
});

test('cess is added as given; negatives are refused', () => {
  assert.equal(computeLine({ qty: 1, unitPrice: 100, gstRatePercent: 28, cess: 12 }, 'inter').lineTotal, 140);
  assert.throws(() => computeLine({ qty: -1, unitPrice: 10, gstRatePercent: 5 }, 'intra'), /negative/);
  assert.throws(() => computeLine({ qty: 1, unitPrice: 10, discount: 20, gstRatePercent: 5 }, 'intra'), /discount/i);
});

test('totals sum the lines and round to whole rupees with an explicit round-off', () => {
  const lines = [
    computeLine({ qty: 3, unitPrice: 33.33, gstRatePercent: 5 }, 'intra'),  // 99.99 + 2.50 + 2.50
    computeLine({ qty: 1, unitPrice: 50.2, gstRatePercent: 0 }, 'intra'),
  ];
  const t = computeTotals(lines);
  assert.equal(t.taxable, 150.19);
  assert.equal(t.cgst + t.sgst, 5);
  assert.equal(t.subtotal, 155.19);
  assert.equal(t.grandTotal, 155);
  assert.equal(t.roundOff, -0.19);
});

test('landed cost per stock unit includes GST only when gstInCost', () => {
  const line = { taxableValue: 1000, cgst: 25, sgst: 25, igst: 0, cess: 0, stockQty: 20 };
  assert.equal(landedCostPerStockUnit(line, { gstInCost: true }), 52.5);
  assert.equal(landedCostPerStockUnit(line, { gstInCost: false }), 50);
  assert.throws(() => landedCostPerStockUnit({ ...line, stockQty: 0 }, { gstInCost: true }), /stock quantity/);
});

test('half-paise rounding: ₹72.50 at 3% IGST = 2.18 (not 2.17)', () => {
  // 72.50 * 3% = 2.175 → rounds to 2.18 with half-up
  const l = computeLine({ qty: 1, unitPrice: 72.5, gstRatePercent: 3 }, 'inter');
  assert.equal(l.igst, 2.18);
});

test('half-paise rounding: ₹42.70 at 5% = 2.14 IGST, 1.07 CGST + 1.07 SGST', () => {
  // 42.70 * 5% = 2.135 → rounds to 2.14 with half-up
  const inter = computeLine({ qty: 1, unitPrice: 42.7, gstRatePercent: 5 }, 'inter');
  assert.equal(inter.igst, 2.14);
  // 42.70 * 2.5% = 1.0675 → rounds to 1.07 each
  const intra = computeLine({ qty: 1, unitPrice: 42.7, gstRatePercent: 5 }, 'intra');
  assert.equal(intra.cgst, 1.07);
  assert.equal(intra.sgst, 1.07);
});

test('sweep: IGST half-up rounding holds for all taxable amounts and valid rates', () => {
  const rates = [3, 5, 18];
  const refFn = (taxablePaise, rate100) => Math.floor((taxablePaise * rate100 + 5000) / 10000) / 100;
  for (let paise = 1; paise <= 20000; paise += 1) {
    const taxableValue = paise / 100;
    for (const rate of rates) {
      const computed = computeLine({ qty: 1, unitPrice: taxableValue, gstRatePercent: rate }, 'inter');
      const reference = refFn(paise, Math.round(rate * 100));
      assert.equal(
        computed.igst,
        reference,
        `taxable ₹${taxableValue} at ${rate}%: got ${computed.igst}, expected ${reference}`,
      );
    }
  }
});

test('sweep: CGST + SGST half-up rounding within 0.01 of IGST for all taxable amounts and rates', () => {
  const rates = [3, 5, 18];
  const refFn = (taxablePaise, rate100) => Math.floor((taxablePaise * rate100 + 5000) / 10000) / 100;
  for (let paise = 1; paise <= 20000; paise += 1) {
    const taxableValue = paise / 100;
    for (const rate of rates) {
      const intra = computeLine({ qty: 1, unitPrice: taxableValue, gstRatePercent: rate }, 'intra');
      const inter = computeLine({ qty: 1, unitPrice: taxableValue, gstRatePercent: rate }, 'inter');
      const reference = refFn(paise, Math.round(rate * 100));
      const difference = Math.abs((intra.cgst + intra.sgst) - reference);
      assert.ok(
        difference <= 0.01 + 1e-9,
        `taxable ₹${taxableValue} at ${rate}%: CGST+SGST=${intra.cgst + intra.sgst}, IGST=${inter.igst}, ref=${reference}, diff=${difference}`,
      );
    }
  }
});
