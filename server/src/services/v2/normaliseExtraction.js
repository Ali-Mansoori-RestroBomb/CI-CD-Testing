import { GST_RATES } from '../../data/hsnPurchaseRates.js';
import { normaliseAlias } from '../../models/v2/SupplierItem.js';
import { normaliseGstin, isValidGstin, resolveTaxMode } from './purchaseTax.js';
import { parsePack, unitFamily, toIngredientUnit, hasMultiplier } from './packParse.js';
import { matchLine } from './invoiceMatch.js';

/**
 * Raw extracted bill → draft bill fields (spec §7 steps 4–5). Pure. Every
 * change to a printed value becomes a warning a person sees during review, and
 * the output always passes buildBill (a reading must never fail the whole bill).
 */

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const r3 = (n) => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const KINDS = new Set(['goods', 'fee', 'discount', 'roundoff']);
const simple = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ')
  .replace(/\b(pvt|private|ltd|limited|llp|co|company|and|the|m s)\b/g, ' ').replace(/\s+/g, ' ').trim();
const words = (s) => simple(s).split(' ').filter(Boolean);

function matchSupplier(raw, suppliers) {
  const g = normaliseGstin(raw.supplierGstin);
  if (isValidGstin(g)) {
    const byGstin = suppliers.find((s) => s.gstin && normaliseGstin(s.gstin) === g);
    if (byGstin) return byGstin;
  }
  const printed = new Set(words(raw.supplierName));
  if (!printed.size) return null;
  const hits = suppliers.filter((s) => { const w = words(s.name); return w.length && w.every((t) => printed.has(t)); });
  return hits.length === 1 ? hits[0] : null;
}

function parseDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s ?? ''));
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCMonth() === Number(m[2]) - 1 ? d : null;
}

function gstRateOf(l) {
  if (isNum(l.gstRate) && GST_RATES.includes(l.gstRate)) return l.gstRate;
  const tax = (l.cgst || 0) + (l.sgst || 0) + (l.igst || 0);
  if (isNum(l.taxable) && l.taxable > 0 && tax > 0) {
    const pct = (tax / l.taxable) * 100;
    const nearest = GST_RATES.reduce((a, b) => (Math.abs(b - pct) < Math.abs(a - pct) ? b : a));
    if (Math.abs(nearest - pct) <= 0.6) return nearest;
  }
  return null;
}

/** Stock units in one billed unit, with a warning when a person should check it. */
export function packSizeFor({ unit, description }, ing, { memory = null, byAlias = false } = {}) {
  const mem = memory?.packSize > 0 ? memory.packSize : null;
  if (byAlias && mem) return { packSize: mem, warning: null };
  const fam = unitFamily(unit);
  if (fam && fam.base !== 'piece') {
    const v = toIngredientUnit(fam.factor, fam.base, ing.unit);
    if (v !== null) return { packSize: v, warning: null };
  }
  if (fam?.base === 'piece' && unitFamily(ing.unit)?.base === 'piece' && !hasMultiplier(description)) {
    return { packSize: 1, warning: null };
  }
  const pack = parsePack(description);
  if (pack) {
    const v = toIngredientUnit(pack.qty, pack.unit, ing.unit);
    if (v !== null) {
      const differs = mem !== null && Math.abs(mem - v) > 1e-6;
      const warning = differs ? `last time one ${unit || 'unit'} was ${mem} ${ing.unit} — check it`
        : (!unit ? 'check how much stock one unit is' : null);
      return { packSize: v, warning };
    }
  }
  if (mem) return { packSize: mem, warning: 'pack size taken from the last bill — check it' };
  return { packSize: 1, warning: `check how much stock one ${unit || 'unit'} is` };
}

export function normaliseExtraction(raw, ctx) {
  const warnings = [];
  const { suppliers = [], supplierItems = [], ingredients = [], restaurant = {}, now = new Date() } = ctx;

  const current = ctx.currentSupplierId ? suppliers.find((s) => String(s._id) === String(ctx.currentSupplierId)) : null;
  const supplier = current || matchSupplier(raw, suppliers);
  if (!supplier && raw.supplierName) warnings.push(`Pick the supplier — ${raw.supplierName} is not in your suppliers yet`);
  else if (!supplier) warnings.push('Pick the supplier for this bill');

  const { taxMode, warnings: taxWarnings } = resolveTaxMode({
    supplierGstin: supplier?.gstin || raw.supplierGstin, supplierStateCode: supplier?.stateCode,
    restaurantGstin: restaurant.gstin, restaurantStateCode: restaurant.stateCode,
  });
  warnings.push(...taxWarnings);

  const buyer = normaliseGstin(raw.buyerGstin);
  if (isValidGstin(buyer) && isValidGstin(restaurant.gstin) && buyer !== normaliseGstin(restaurant.gstin)) {
    warnings.push(`This bill is made out to GSTIN ${buyer}, not your outlet`);
  }

  let invoiceDate = null;
  if (raw.invoiceDate) {
    invoiceDate = parseDate(raw.invoiceDate);
    if (!invoiceDate) warnings.push('The bill date could not be read');
    else if (invoiceDate.getTime() > now.getTime() + 86400000) warnings.push('The bill date is in the future — check it');
  }

  const sid = supplier ? String(supplier._id) : null;
  const memories = supplierItems.filter((si) => sid && String(si.supplierId) === sid);
  const aliases = memories.flatMap((si) => [...(si.aliases || []), normaliseAlias(si.supplierItemName)].filter(Boolean)
    .map((alias) => ({ alias, ingredientId: String(si.ingredientId), supplierItemId: String(si._id) })));
  const ingById = new Map(ingredients.map((i) => [String(i._id), i]));

  let sawIgst = false; let sawCgst = false;
  const kept = (raw.lines || []).filter((l) => (KINDS.has(l.kind) ? l.kind : 'goods') !== 'roundoff');
  const lines = kept.map((l, i) => {
    const warn = (m) => warnings.push(`Line ${i + 1}: ${m}`);
    const kind = KINDS.has(l.kind) ? l.kind : 'goods';
    if ((l.igst || 0) > 0) sawIgst = true;
    if ((l.cgst || 0) > 0 || (l.sgst || 0) > 0) sawCgst = true;
    const description = String(l.description || '').trim().slice(0, 300);
    const common = {
      description,
      hsnCode: /^\d{4,8}$/.test(String(l.hsn ?? '').replace(/\D/g, '')) ? String(l.hsn).replace(/\D/g, '') : null,
      billedUnit: l.unit ? String(l.unit).slice(0, 30) : null,
      mrp: isNum(l.mrp) && l.mrp >= 0 ? r2(l.mrp) : null,
      cess: isNum(l.cess) && l.cess >= 0 ? r2(l.cess) : 0,
      gstRatePercent: gstRateOf(l),
      ingredientId: null, supplierItemId: null, packSize: null,
    };
    if (isNum(l.gstRate) && !GST_RATES.includes(l.gstRate)) {
      if (common.gstRatePercent === null) warn(`GST ${l.gstRate}% is not a valid rate — check it`);
      else warn(`GST ${l.gstRate}% is not a valid rate — used ${common.gstRatePercent}% from the tax amounts, check it`);
    }
    const ignored = { status: 'ignored', confidence: null, by: null };

    if (kind === 'discount') {
      const amount = Math.abs(isNum(l.taxable) ? l.taxable : isNum(l.rate) ? l.rate : isNum(l.total) ? l.total : 0);
      warn(`a discount of ₹${amount.toFixed(2)} is on the bill — enter it on the item it applies to`);
      return { ...common, billedQty: 0, unitPrice: 0, discount: 0, gstRatePercent: null, billedLineTotal: null, match: ignored };
    }
    if (kind === 'fee') {
      const amount = Math.abs(isNum(l.taxable) ? l.taxable : isNum(l.rate) ? l.rate * (isNum(l.qty) ? Math.abs(l.qty) : 1) : isNum(l.total) ? l.total : 0);
      return { ...common, billedQty: 1, unitPrice: r2(amount), discount: 0, billedLineTotal: isNum(l.total) ? Math.abs(l.total) : null, match: ignored };
    }

    let billedQty = 0;
    if (!isNum(l.qty)) warn('quantity not read');
    else if (l.qty < 0) warn('quantity was negative — check it');
    else { billedQty = r3(l.qty); if (billedQty !== l.qty) warn(`quantity rounded to ${billedQty}`); }

    let unitPrice = 0;
    if (isNum(l.rate) && l.rate < 0) warn('price was negative — check it');
    else if (isNum(l.rate)) { unitPrice = r2(l.rate); if (unitPrice !== l.rate) warn(`price rounded to ${unitPrice}`); }
    else if (isNum(l.taxable) && l.taxable >= 0 && billedQty > 0) { unitPrice = r2((l.taxable + Math.abs(l.discount || 0)) / billedQty); warn('price worked out from the amount'); }
    else warn('price not read');

    let discount = isNum(l.discount) ? r2(Math.abs(l.discount)) : 0;
    const gross = Math.floor(billedQty * unitPrice * 100) / 100;
    if (discount > gross) { discount = gross; warn(`discount was more than the line — capped at ₹${gross.toFixed(2)}`); }

    const m = matchLine(description, { aliases, ingredients });
    const ing = m.ingredientId ? ingById.get(m.ingredientId) : null;
    const memory = ing ? memories.find((si) => String(si.ingredientId) === m.ingredientId) : null;
    let packSize = null;
    if (ing) {
      const p = packSizeFor({ unit: l.unit, description }, ing, { memory, byAlias: m.by === 'alias' });
      packSize = p.packSize;
      if (p.warning) warn(p.warning);
    }
    return {
      ...common,
      billedQty, unitPrice, discount,
      billedLineTotal: isNum(l.total) ? l.total : null,
      ingredientId: m.ingredientId,
      supplierItemId: m.supplierItemId || (memory ? String(memory._id) : null),
      packSize,
      match: { status: m.status, confidence: m.confidence, by: m.by },
    };
  });

  if (taxMode === 'intra' && sawIgst) warnings.push('The bill shows IGST but this supplier is in your state — check the tax type');
  if (taxMode === 'inter' && sawCgst) warnings.push('The bill shows CGST/SGST but this supplier is in another state — check the tax type');
  for (const n of raw.notes || []) warnings.push(`Note from the reader: ${String(n).slice(0, 200)}`);

  return {
    supplierId: sid,
    supplierNameRaw: raw.supplierName ? String(raw.supplierName).slice(0, 200) : null,
    supplierGstinRaw: raw.supplierGstin ? normaliseGstin(raw.supplierGstin).slice(0, 20) : null,
    vendorPreset: ['hyperpure', 'blinkit', 'zepto'].includes(raw.vendor) ? raw.vendor : 'generic',
    invoiceNumber: raw.invoiceNumber ? String(raw.invoiceNumber).trim().slice(0, 60) : '',
    invoiceDate,
    taxMode,
    billedGrandTotal: isNum(raw.totals?.grandTotal) ? raw.totals.grandTotal : null,
    lines,
    warnings,
  };
}
