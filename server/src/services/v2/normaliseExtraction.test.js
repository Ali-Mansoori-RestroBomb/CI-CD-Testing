import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normaliseExtraction } from './normaliseExtraction.js';
import { buildBill } from './billCompute.js';

const SUP = { _id: 's1', name: 'Hyperpure', gstin: '27AAACZ1234A1Z5' };
const ctx = (over = {}) => ({
  suppliers: [SUP, { _id: 's2', name: 'Ram Traders' }],
  supplierItems: [{ _id: 'si1', supplierId: 's1', ingredientId: 'milk', aliases: ['amul taaza 1l x 12'], supplierItemName: 'Amul Taaza 1L x 12', packSize: 12 }],
  ingredients: [{ _id: 'milk', name: 'Milk', unit: 'litre' }, { _id: 'onion', name: 'Onion', unit: 'kg' }, { _id: 'paneer', name: 'Paneer', unit: 'g' }, { _id: 'egg', name: 'Egg', unit: 'piece' }],
  restaurant: { gstin: '27AAACR5055K1Z7' },
  now: new Date('2026-10-05T00:00:00Z'),
  ...over,
});
const line = (o) => ({ description: '', hsn: null, qty: 1, unit: null, mrp: null, rate: null, discount: null, taxable: null, gstRate: null, cgst: null, sgst: null, igst: null, cess: null, total: null, kind: 'goods', ...o });
const bill = (o) => ({ vendor: 'hyperpure', supplierName: 'Zomato Hyperpure Pvt Ltd', supplierGstin: '27aaacz1234a1z5', buyerGstin: null, invoiceNumber: ' HP-1 ', invoiceDate: '2026-10-01', legible: true, lines: [], totals: { grandTotal: null }, notes: [], ...o });

test('supplier by GSTIN, preset, number, date, tax split', () => {
  const r = normaliseExtraction(bill({ totals: { grandTotal: 1260 } }), ctx());
  assert.deepEqual([r.supplierId, r.vendorPreset, r.invoiceNumber, r.invoiceDate.toISOString().slice(0, 10), r.taxMode, r.billedGrandTotal],
    ['s1', 'hyperpure', 'HP-1', '2026-10-01', 'intra', 1260]);
  assert.deepEqual(r.warnings, []);
});

test('supplier by name when there is no GSTIN; unknown supplier asks; a chosen supplier wins', () => {
  assert.equal(normaliseExtraction(bill({ supplierGstin: null, supplierName: 'RAM TRADERS' }), ctx()).supplierId, 's2');
  const u = normaliseExtraction(bill({ supplierGstin: null, supplierName: 'New Vendor', vendor: 'other' }), ctx());
  assert.equal(u.supplierId, null);
  assert.equal(u.vendorPreset, 'generic');
  assert.ok(u.warnings.includes('Pick the supplier — New Vendor is not in your suppliers yet'));
  assert.equal(normaliseExtraction(bill({}), ctx({ currentSupplierId: 's2' })).supplierId, 's2');
});

test('lines: alias match with remembered pack, unit conversion, pack text, pieces, unknown pack', () => {
  const r = normaliseExtraction(bill({ lines: [
    line({ description: 'Amul Taaza 1L x 12', qty: 2, unit: 'crate', rate: 600, gstRate: 5, total: 1260, mrp: 720, hsn: '0401' }),
    line({ description: 'Onion', qty: 5, unit: 'kg', rate: 30, gstRate: 0 }),
    line({ description: 'Paneer 200g (Pack of 2)', qty: 3, unit: 'pkt', rate: 90, gstRate: 5 }),
    line({ description: 'Egg', qty: 30, unit: 'pcs', rate: 6, gstRate: 0 }),
    line({ description: 'Onion', qty: 2, unit: 'sack', rate: 1000, gstRate: 0 }),
  ] }), ctx());
  const L = r.lines;
  assert.deepEqual(L.map((l) => [l.ingredientId, l.packSize, l.match.status, l.match.by]), [
    ['milk', 12, 'matched', 'alias'], ['onion', 1, 'matched', 'name'], ['paneer', 400, 'matched', 'name'], ['egg', 1, 'matched', 'name'], ['onion', 1, 'matched', 'name'],
  ]);
  assert.equal(L[0].supplierItemId, 'si1');
  assert.deepEqual([L[0].mrp, L[0].hsnCode, L[0].billedLineTotal, L[0].billedUnit], [720, '0401', 1260, 'crate']);
  assert.ok(r.warnings.includes('Line 5: check how much stock one sack is'));
});

test('numbers: rounding warns, price from amount, GST rate derived or dropped, non-goods ignored', () => {
  const r = normaliseExtraction(bill({ lines: [
    line({ description: 'Onion', qty: 1.23456, unit: 'kg', rate: 30.556, gstRate: 0 }),
    line({ description: 'Onion', qty: 4, unit: 'kg', rate: null, taxable: 130, gstRate: null, cgst: 3.25, sgst: 3.25 }),
    line({ description: 'Onion', qty: 1, unit: 'kg', rate: 10, gstRate: 7 }),
    line({ description: 'Delivery fee', qty: null, taxable: 30, gstRate: 18, kind: 'fee' }),
    line({ description: 'Mystery item', qty: null, rate: 5 }),
  ] }), ctx());
  const L = r.lines;
  assert.deepEqual([L[0].billedQty, L[0].unitPrice], [1.235, 30.56]);
  assert.ok(r.warnings.includes('Line 1: quantity rounded to 1.235'));
  assert.ok(r.warnings.includes('Line 1: price rounded to 30.56'));
  assert.deepEqual([L[1].unitPrice, L[1].gstRatePercent], [32.5, 5]);
  assert.ok(r.warnings.includes('Line 2: price worked out from the amount'));
  assert.equal(L[2].gstRatePercent, null);
  assert.ok(r.warnings.includes('Line 3: GST 7% is not a valid rate — check it'));
  assert.deepEqual([L[3].match.status, L[3].billedQty, L[3].unitPrice], ['ignored', 1, 30]);
  assert.deepEqual([L[4].billedQty, L[4].match.status], [0, 'unmatched']);
  assert.ok(r.warnings.includes('Line 5: quantity not read'));
});

test('round-off, discount rows, negatives and over-large discounts never break the bill', () => {
  const r = normaliseExtraction(bill({ lines: [
    line({ description: 'Onion', qty: 5, unit: 'kg', rate: 30, gstRate: 0 }),
    line({ description: 'Round off', qty: null, rate: -0.4, kind: 'roundoff' }),
    line({ description: 'Coupon', qty: null, taxable: 40, kind: 'discount' }),
    line({ description: 'Onion', qty: -2, unit: 'kg', rate: -5, gstRate: 0 }),
    line({ description: 'Onion', qty: 1, unit: 'kg', rate: 10, discount: 15, gstRate: 0 }),
  ] }), ctx());
  assert.equal(r.lines.length, 4); // round-off row dropped
  assert.deepEqual([r.lines[1].match.status, r.lines[1].billedQty, r.lines[1].unitPrice], ['ignored', 0, 0]);
  assert.ok(r.warnings.includes('Line 2: a discount of ₹40.00 is on the bill — enter it on the item it applies to'));
  assert.deepEqual([r.lines[2].billedQty, r.lines[2].unitPrice], [0, 0]);
  assert.ok(r.warnings.includes('Line 3: quantity was negative — check it'));
  assert.ok(r.warnings.includes('Line 3: price was negative — check it'));
  assert.equal(r.lines[3].discount, 10);
  assert.ok(r.warnings.includes('Line 4: discount was more than the line — capped at ₹10.00'));
  assert.doesNotThrow(() => buildBill({ lines: r.lines, taxMode: r.taxMode }));
});

test('pack size: counted items are not multiplied twice; memory only trusted on an alias match', () => {
  const memo = ctx({ supplierItems: [{ _id: 'si1', supplierId: 's1', ingredientId: 'milk', aliases: ['amul taaza 1l x 12'], supplierItemName: 'Amul Taaza 1L x 12', packSize: 12 }] });
  const r = normaliseExtraction(bill({ lines: [
    line({ description: 'Eggs 30 pcs', qty: 30, unit: 'pcs', rate: 6, gstRate: 0 }),
    line({ description: 'Milk 500 ml pouch', qty: 10, unit: 'pcs', rate: 28, gstRate: 0 }),
  ] }), memo);
  assert.deepEqual(r.lines.map((l) => [l.ingredientId, l.packSize]), [['egg', 1], ['milk', 0.5]]);
  assert.ok(r.warnings.includes('Line 2: last time one pcs was 12 litre — check it'));
});

test('supplier name: every saved-name word must be printed; one match only', () => {
  const c = ctx({ suppliers: [{ _id: 's9', name: 'Ram' }] });
  assert.equal(normaliseExtraction(bill({ supplierGstin: null, supplierName: 'Ramesh Traders' }), c).supplierId, null);
  assert.equal(normaliseExtraction(bill({ supplierGstin: null, supplierName: 'Ram & Sons Pvt Ltd' }), c).supplierId, 's9');
});

test('warnings: buyer GSTIN not ours, future date, tax type contradicts the bill, model notes', () => {
  const r = normaliseExtraction(bill({
    buyerGstin: '29AAACR9999K1Z1', invoiceDate: '2026-12-01', notes: ['page 2 is cut off'],
    lines: [line({ description: 'Onion', qty: 1, unit: 'kg', rate: 10, gstRate: 5, igst: 0.5 })],
  }), ctx());
  assert.ok(r.warnings.includes('This bill is made out to GSTIN 29AAACR9999K1Z1, not your outlet'));
  assert.ok(r.warnings.includes('The bill date is in the future — check it'));
  assert.ok(r.warnings.includes('The bill shows IGST but this supplier is in your state — check the tax type'));
  assert.ok(r.warnings.includes('Note from the reader: page 2 is cut off'));
  const bad = normaliseExtraction(bill({ invoiceDate: '31/13/2026' }), ctx());
  assert.equal(bad.invoiceDate, null);
  assert.ok(bad.warnings.includes('The bill date could not be read'));
});

test('no silent guesses: a missing unit on a counted item, a replaced GST rate', () => {
  const r = normaliseExtraction(bill({ lines: [
    line({ description: 'Eggs 30 pcs', qty: 30, unit: null, rate: 6, gstRate: 0 }),
    line({ description: 'Onion', qty: 1, unit: 'kg', rate: 100, gstRate: 7, cgst: 2.5, sgst: 2.5, taxable: 100 }),
  ] }), ctx());
  assert.ok(r.warnings.includes('Line 1: check how much stock one unit is'));
  assert.equal(r.lines[1].gstRatePercent, 5);
  assert.ok(r.warnings.includes('Line 2: GST 7% is not a valid rate — used 5% from the tax amounts, check it'));
});
