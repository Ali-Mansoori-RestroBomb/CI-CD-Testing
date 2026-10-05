/**
 * Purchase-side GST math (spec 2026-10-05 §5.4, item #8). Pure.
 *
 * Money is rounded to paise at each line, the way bills are printed; the bill
 * total is rounded to whole rupees with an explicit round-off, the way Indian
 * tax invoices show it. Intra-state GST is split into equal CGST and SGST
 * halves, each rounded independently; inter-state is a single IGST.
 */

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const r6 = (n) => Math.round((Number(n) + Number.EPSILON) * 1e6) / 1e6;

export function normaliseGstin(s) {
  return String(s ?? '').trim().toUpperCase();
}

export function isValidGstin(s) {
  return GSTIN_RE.test(normaliseGstin(s));
}

export function stateCodeFromGstin(s) {
  const g = normaliseGstin(s);
  return GSTIN_RE.test(g) ? g.slice(0, 2) : null;
}

export function taxModeFor({ supplierGstin, supplierStateCode, restaurantGstin, restaurantStateCode } = {}) {
  if (!isValidGstin(supplierGstin)) return 'unregistered';
  const supplierState = stateCodeFromGstin(supplierGstin) || supplierStateCode || null;
  const restaurantState = stateCodeFromGstin(restaurantGstin) || restaurantStateCode || null;
  if (!restaurantState || !supplierState) return 'intra';
  return supplierState === restaurantState ? 'intra' : 'inter';
}

export function computeLine({ qty, unitPrice, discount = 0, gstRatePercent = 0, cess = 0 }, taxMode) {
  const q = Number(qty);
  const p = Number(unitPrice);
  const d = Number(discount) || 0;
  const rate = Number(gstRatePercent) || 0;
  const c = Number(cess) || 0;
  if (![q, p, d, rate, c].every((n) => Number.isFinite(n) && n >= 0)) {
    throw new Error('Quantity, price, discount, GST rate and cess cannot be negative');
  }
  const gross = q * p;
  if (d > gross + 1e-9) throw new Error('A discount cannot be larger than the line amount');
  const taxableValue = r2(gross - d);

  // Compute in integer paise with half-up rounding for accuracy.
  // taxableValue is already r2'd (paise-rounded), so * 100 gives integer paise.
  const taxablePaise = Math.round(taxableValue * 100);
  // rate is a percentage; rate100 is rate in units of 0.01% (e.g., 3% → 300, 5% → 500, 0.25% → 25).
  const rate100 = Math.round(rate * 100);

  let cgstPaise = 0; let sgstPaise = 0; let igstPaise = 0;
  if (taxMode === 'intra') {
    // Each of CGST and SGST is half of the full GST (rate/2). In paise: (taxablePaise * rate100) / 20000, half-up.
    const halfPaise = Math.floor((taxablePaise * rate100 + 10000) / 20000);
    cgstPaise = halfPaise;
    sgstPaise = halfPaise;
  } else if (taxMode === 'inter') {
    // IGST is the full rate. In paise: (taxablePaise * rate100) / 10000, half-up.
    igstPaise = Math.floor((taxablePaise * rate100 + 5000) / 10000);
  }

  const cessPaise = taxMode === 'unregistered' ? 0 : Math.round(c * 100);
  const lineTotalPaise = taxablePaise + cgstPaise + sgstPaise + igstPaise + cessPaise;

  return {
    taxableValue,
    cgst: cgstPaise / 100,
    sgst: sgstPaise / 100,
    igst: igstPaise / 100,
    cess: cessPaise / 100,
    lineTotal: r2(lineTotalPaise / 100),
  };
}

export function computeTotals(lines = []) {
  const sum = (k) => r2(lines.reduce((s, l) => s + (Number(l[k]) || 0), 0));
  const taxable = sum('taxableValue');
  const cgst = sum('cgst');
  const sgst = sum('sgst');
  const igst = sum('igst');
  const cess = sum('cess');
  const subtotal = r2(taxable + cgst + sgst + igst + cess);
  const grandTotal = Math.round(subtotal);
  return { taxable, cgst, sgst, igst, cess, subtotal, roundOff: r2(grandTotal - subtotal), grandTotal };
}

export function landedCostPerStockUnit(line, { gstInCost }) {
  const qty = Number(line.stockQty);
  if (!(qty > 0)) throw new Error('A line needs a stock quantity above 0 to cost it');
  const tax = gstInCost ? (Number(line.cgst) || 0) + (Number(line.sgst) || 0) + (Number(line.igst) || 0) + (Number(line.cess) || 0) : 0;
  return r6(((Number(line.taxableValue) || 0) + tax) / qty);
}
