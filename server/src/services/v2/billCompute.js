import { computeLine, computeTotals } from './purchaseTax.js';

/**
 * A bill's lines → computed lines, totals and human-readable checks (spec §5.4,
 * §7 step 4). Pure. Printed values are kept beside computed ones; a difference
 * over ₹1 becomes a check, never a correction.
 */

const TOLERANCE = 1;
const r3 = (n) => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
const money = (n) => `₹${Number(n).toFixed(2)}`;

function lineError(i, message) {
  return Object.assign(new Error(`Line ${i + 1}: ${message}`), { status: 400 });
}

/** Blank → null; anything else must be a finite number. */
function numField(i, v, label) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) throw lineError(i, `${label} must be a number`);
  return n;
}

export function buildBill({ lines = [], taxMode, billedGrandTotal = null }) {
  if (!['intra', 'inter', 'unregistered'].includes(taxMode)) {
    throw Object.assign(new Error(`Unknown tax mode: ${taxMode}`), { status: 400 });
  }
  let billed = null;
  if (billedGrandTotal !== null && billedGrandTotal !== undefined && billedGrandTotal !== '') {
    billed = Number(billedGrandTotal);
    if (!Number.isFinite(billed)) throw Object.assign(new Error('The bill total must be a number'), { status: 400 });
  }
  const checks = [];
  const out = lines.map((input, i) => {
    const packSize = numField(i, input.packSize, 'pack size');
    if (packSize !== null && packSize < 0) throw lineError(i, 'pack size cannot be negative');
    const billedQty = numField(i, input.billedQty, 'quantity') ?? 0;
    const unitPrice = numField(i, input.unitPrice, 'price') ?? 0;
    const discount = numField(i, input.discount, 'discount') ?? 0;
    const cess = numField(i, input.cess, 'cess') ?? 0;
    const gstRatePercent = numField(i, input.gstRatePercent, 'GST rate');
    const billedLineTotal = numField(i, input.billedLineTotal, 'printed total');
    let tax;
    try {
      tax = computeLine({ qty: billedQty, unitPrice, discount, gstRatePercent: gstRatePercent ?? 0, cess }, taxMode);
    } catch (err) {
      throw lineError(i, err.message);
    }
    const ignored = input.match?.status === 'ignored';
    const stockQty = ignored ? 0 : r3(billedQty * (packSize > 0 ? packSize : 1));
    if (billedLineTotal !== null && Math.abs(billedLineTotal - tax.lineTotal) > TOLERANCE) {
      const name = input.description ? ` (${input.description})` : '';
      checks.push(`Line ${i + 1}${name}: the bill says ${money(billedLineTotal)}, the items add up to ${money(tax.lineTotal)}`);
    }
    return { ...input, billedQty, unitPrice, discount, cess, packSize, gstRatePercent, billedLineTotal, stockQty, ...tax };
  });
  const totals = { ...computeTotals(out), billedGrandTotal: billed };
  if (billed !== null && Math.abs(billed - totals.grandTotal) > TOLERANCE) {
    checks.push(`The bill total says ${money(billed)}, the lines add up to ${money(totals.grandTotal)}`);
  }
  return { lines: out, totals, checks };
}

/** Copied literally into client/src/pages/owner/inventory/v2/bills/__tests__/billMath.test.js (Task 9). */
export const SHARED_VECTORS = [
  { input: { billedQty: 1, unitPrice: 10.01, gstRatePercent: 5 }, taxMode: 'intra', expect: { taxableValue: 10.01, cgst: 0.25, sgst: 0.25, igst: 0, lineTotal: 10.51 } },
  { input: { billedQty: 1, unitPrice: 10.01, gstRatePercent: 5 }, taxMode: 'inter', expect: { taxableValue: 10.01, cgst: 0, sgst: 0, igst: 0.5, lineTotal: 10.51 } },
  { input: { billedQty: 2.5, unitPrice: 33.33, gstRatePercent: 0 }, taxMode: 'intra', expect: { taxableValue: 83.33, lineTotal: 83.33 } },
  { input: { billedQty: 3, unitPrice: 99.99, discount: 10, gstRatePercent: 18 }, taxMode: 'intra', expect: { taxableValue: 289.97, cgst: 26.1, sgst: 26.1, lineTotal: 342.17 } },
  { input: { billedQty: 1, unitPrice: 100, gstRatePercent: 18, cess: 12 }, taxMode: 'unregistered', expect: { taxableValue: 100, cgst: 0, igst: 0, cess: 0, lineTotal: 100 } },
  { input: { billedQty: 4, unitPrice: 12.5, gstRatePercent: 12 }, taxMode: 'inter', expect: { taxableValue: 50, igst: 6, lineTotal: 56 } },
];
