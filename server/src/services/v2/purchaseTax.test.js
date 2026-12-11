import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normaliseGstin, isValidGstin, stateCodeFromGstin, taxModeFor,
  computeLine, computeTotals, landedCostPerStockUnit,
  resolveTaxMode, RESTAURANT_GSTIN_INVALID, RESTAURANT_STATE_UNKNOWN,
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

// INDEPENDENT reference: parses the decimal strings with BigInt — no floats and
// no reuse of the implementation's formula.
function toUnits(str, places) {
  const [i, f = ''] = String(str).split('.');
  return BigInt(i) * 10n ** BigInt(places) + BigInt((f + '0'.repeat(places)).slice(0, places) || '0');
}
const halfUpDiv = (n, d) => (n + d / 2n) / d; // n, d ≥ 0; d even
function refLine(qtyStr, priceStr, rateStr) {
  const grossMilliPaise = toUnits(qtyStr, 3) * toUnits(priceStr, 2);
  const taxablePaise = halfUpDiv(grossMilliPaise, 1000n);
  const rate100 = toUnits(rateStr, 2); // percent in hundredths
  return {
    taxablePaise,
    igstPaise: halfUpDiv(taxablePaise * rate100, 10000n),
    halfPaise: halfUpDiv(taxablePaise * rate100, 20000n),
  };
}
const paise = (b) => Number(b) / 100;

test('taxable value rounds half-paisa UP (final-review probes)', () => {
  assert.equal(computeLine({ qty: 2.5, unitPrice: 33.33, gstRatePercent: 0 }, 'intra').taxableValue, 83.33);
  assert.equal(computeLine({ qty: 0.75, unitPrice: 50.86, gstRatePercent: 0 }, 'intra').taxableValue, 38.15);
  assert.equal(computeLine({ qty: 0.47, unitPrice: 170.5, gstRatePercent: 0 }, 'intra').taxableValue, 80.14);
});

test('sweep: taxable value and IGST match a BigInt reference (qty 3 dp, price 2 dp)', () => {
  let seed = 12345;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const rates = ['0', '0.25', '3', '5', '12', '18', '28', '40'];
  for (let i = 0; i < 5000; i += 1) {
    const qm = 1 + rnd(99999); // 0.001 … 99.999
    const pp = 1 + rnd(999999); // 0.01 … 9999.99
    const qtyStr = `${Math.floor(qm / 1000)}.${String(qm % 1000).padStart(3, '0')}`;
    const priceStr = `${Math.floor(pp / 100)}.${String(pp % 100).padStart(2, '0')}`;
    const rateStr = rates[i % rates.length];
    const ref = refLine(qtyStr, priceStr, rateStr);
    const inter = computeLine({ qty: Number(qtyStr), unitPrice: Number(priceStr), gstRatePercent: Number(rateStr) }, 'inter');
    assert.equal(inter.taxableValue, paise(ref.taxablePaise), `${qtyStr} × ${priceStr}`);
    assert.equal(inter.igst, paise(ref.igstPaise), `${qtyStr} × ${priceStr} at ${rateStr}%`);
    const intra = computeLine({ qty: Number(qtyStr), unitPrice: Number(priceStr), gstRatePercent: Number(rateStr) }, 'intra');
    assert.equal(intra.cgst, paise(ref.halfPaise), `CGST ${qtyStr} × ${priceStr} at ${rateStr}%`);
    assert.equal(intra.sgst, paise(ref.halfPaise));
  }
});

test('sweep: IGST half-up rounding matches a BigInt reference for every taxable amount', () => {
  const rates = ['3', '5', '18'];
  for (let p = 1; p <= 20000; p += 1) {
    const priceStr = `${Math.floor(p / 100)}.${String(p % 100).padStart(2, '0')}`;
    for (const rateStr of rates) {
      const computed = computeLine({ qty: 1, unitPrice: Number(priceStr), gstRatePercent: Number(rateStr) }, 'inter');
      const reference = paise(refLine('1', priceStr, rateStr).igstPaise);
      assert.equal(computed.igst, reference, `taxable ₹${priceStr} at ${rateStr}%: got ${computed.igst}, expected ${reference}`);
    }
  }
});

test('sweep: CGST + SGST within 0.01 of the BigInt IGST reference for every taxable amount', () => {
  const rates = ['3', '5', '18'];
  for (let p = 1; p <= 20000; p += 1) {
    const priceStr = `${Math.floor(p / 100)}.${String(p % 100).padStart(2, '0')}`;
    for (const rateStr of rates) {
      const intra = computeLine({ qty: 1, unitPrice: Number(priceStr), gstRatePercent: Number(rateStr) }, 'intra');
      const ref = refLine('1', priceStr, rateStr);
      assert.equal(intra.cgst, paise(ref.halfPaise), `CGST ₹${priceStr} at ${rateStr}%`);
      const difference = Math.abs((intra.cgst + intra.sgst) - paise(ref.igstPaise));
      assert.ok(difference <= 0.01 + 1e-9, `taxable ₹${priceStr} at ${rateStr}%: diff=${difference}`);
    }
  }
});

test('an unknown tax mode or a rate outside GST_RATES is refused', () => {
  assert.throws(() => computeLine({ qty: 1, unitPrice: 10, gstRatePercent: 5 }), /tax mode/i);
  assert.throws(() => computeLine({ qty: 1, unitPrice: 10, gstRatePercent: 5 }, 'interstate'), /tax mode/i);
  assert.throws(() => computeLine({ qty: 1, unitPrice: 10, gstRatePercent: 7 }, 'intra'),
    /^Error: GST rate must be one of 0, 0.25, 3, 5, 12, 18, 28 or 40$/);
  assert.throws(() => computeLine({ qty: 1, unitPrice: 10, gstRatePercent: 7.5 }, 'unregistered'), /GST rate must be one of/);
  for (const r of [0, 0.25, 3, 5, 12, 18, 28, 40]) {
    assert.doesNotThrow(() => computeLine({ qty: 1, unitPrice: 10, gstRatePercent: r }, 'unregistered'));
  }
});

test('computeLine refuses precision it would silently round away', () => {
  assert.throws(() => computeLine({ qty: 1.0005, unitPrice: 10 }, 'intra'), /Quantity can have at most 3 decimals/);
  assert.throws(() => computeLine({ qty: 1, unitPrice: 10.005 }, 'intra'), /at most 2 decimals/);
  assert.throws(() => computeLine({ qty: 1, unitPrice: 10, discount: 0.001 }, 'intra'), /at most 2 decimals/);
  assert.throws(() => computeLine({ qty: 1, unitPrice: 10, cess: 0.125 }, 'intra'), /at most 2 decimals/);
  assert.throws(() => computeLine({ qty: 1e-7, unitPrice: 10 }, 'intra'), /Quantity can have at most 3 decimals/);
  // Exactly at the limit is fine.
  assert.equal(computeLine({ qty: 2.125, unitPrice: 33.33 }, 'unregistered').taxableValue, 70.83);
});

test('resolveTaxMode surfaces an outlet GSTIN or state problem instead of guessing quietly', () => {
  const supplierGstin = '27AAACZ1234A1Z5';
  assert.deepEqual(resolveTaxMode({ supplierGstin, restaurantGstin: '27AAACR5055K1Z7' }), { taxMode: 'intra', warnings: [] });
  assert.deepEqual(resolveTaxMode({ supplierGstin, restaurantGstin: '29AAACR5055K1Z7' }), { taxMode: 'inter', warnings: [] });
  assert.deepEqual(resolveTaxMode({ supplierGstin, restaurantGstin: 'NOT-A-GSTIN', restaurantStateCode: '27' }),
    { taxMode: 'intra', warnings: [RESTAURANT_GSTIN_INVALID] });
  assert.deepEqual(resolveTaxMode({ supplierGstin }), { taxMode: 'intra', warnings: [RESTAURANT_STATE_UNKNOWN] });
  assert.deepEqual(resolveTaxMode({ supplierGstin: '', restaurantGstin: 'junk' }), { taxMode: 'unregistered', warnings: [] });
});
