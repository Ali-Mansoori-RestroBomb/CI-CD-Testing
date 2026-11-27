/**
 * Session-level bill math: item lines, offer discounts, manual discount, GST.
 * Used by getTableBill, invoices, and public customer bill snapshot.
 *
 * Totals delegate to the pure `computeBill` primitive in shared/billingMath.js
 * so cloud, relay (print agent), and client all produce byte-identical bills.
 * The session-aware logic — voided item filtering, per-order offer capping,
 * the `replacedOffer` rule, the `fixed | percentage` discount types, and the
 * CGST/SGST split — stays here.
 */

import { computeBill } from '../shared/billingMath.js';

export const MANUAL_DISCOUNT_REASONS = [
  'complaint',
  'regular_customer',
  'staff_error',
  'festival',
  'manager_discretion',
  'other',
];

export const ITEM_ADJUSTMENT_REASONS = [
  'cancelled',
  'wrong_qty',
  'wrong_price',
  'customer_complaint',
  'other',
];

export function isManualDiscountReason(s) {
  return typeof s === 'string' && MANUAL_DISCOUNT_REASONS.includes(s);
}

export function isItemAdjustmentReason(s) {
  return typeof s === 'string' && ITEM_ADJUSTMENT_REASONS.includes(s);
}

/** True if line is excluded from bill totals and customer display. */
export function isItemVoided(item) {
  return item?.billAdjustment?.voided === true;
}

/** Line total using current quantity × price (0 if voided). */
/**
 * What makes two punched lines the SAME line on a printed bill.
 *
 * Strict on purpose. Merging is a convenience for the reader, so anything that
 * could make two lines genuinely different sales — a different price, a
 * variant, a modifier, a kitchen note, a line-level adjustment, a tax
 * exemption — must keep them apart. Getting this wrong hides a real difference
 * behind a bigger number, which is far worse than a long bill.
 *
 * MIRRORED IN `client/src/services/billLines.js`, which prints the same bill
 * from a tablet during an outage. Change one, change the other.
 */
// A kitchen note is deliberately not part of the key: it is on the KOT, not the
// bill, so two lines differing only by a note are the same sale (see billLines.js).
function billLineKey(item) {
  return JSON.stringify([
    item.menuItemId ? String(item.menuItemId) : (item.name || ''),
    item.name || '',
    item.variantLabel || '',
    Number(item.price) || 0,
    (item.selectedModifiers || []).map((m) => [m?.label ?? '', m?.priceAdjust ?? '']),
    item.taxExempt === true,
    item.billAdjustment ?? null,
  ]);
}

/**
 * Collapse identical lines into one, summing the quantity.
 *
 * A dine-in bill covers the whole session, so every round a captain punches
 * adds its own line: Jalaram bill 28 printed "Fulka Roti Ghee" fourteen times,
 * 21 lines for 7 dishes. The money was right and the paper was unreadable.
 *
 * Never mutates the input — the same order documents are used to compute the
 * money — and the sum of qty x price is unchanged by construction, since only
 * lines that already share a price are ever combined. Voided lines pass through
 * untouched: they carry their own meaning and must not absorb a live sale.
 *
 * @param {object[]} items
 * @returns {object[]} new line objects, in first-seen order
 */
export function mergeBillLines(items) {
  const merged = [];
  const byKey = new Map();
  for (const item of items || []) {
    if (!item) continue;
    const plain = item.toObject?.() ?? item;
    if (isItemVoided(plain)) { merged.push(plain); continue; }
    const key = billLineKey(plain);
    const seen = byKey.get(key);
    if (seen) {
      seen.quantity = (Number(seen.quantity) || 0) + (Number(plain.quantity) || 0);
      continue;
    }
    const copy = { ...plain, quantity: Number(plain.quantity) || 0 };
    byKey.set(key, copy);
    merged.push(copy);
  }
  return merged;
}

export function lineTotal(item) {
  if (!item || isItemVoided(item)) return 0;
  const q = Number(item.quantity) || 0;
  const p = Number(item.price) || 0;
  return q * p;
}

export function orderRawSubtotal(order) {
  return (order.items || []).reduce((sum, it) => sum + lineTotal(it), 0);
}

export function ordersRawSubtotal(orders) {
  return (orders || []).reduce((sum, o) => sum + orderRawSubtotal(o), 0);
}

/**
 * Split `total` across `weights` proportionally, rounded to 2 decimals, with the
 * parts summing EXACTLY to `total` (largest-remainder). Falls back to an even
 * split when all weights are zero. Returns an array aligned to `weights`.
 */
export function allocateByWeight(weights, total) {
  const n = weights.length;
  if (n === 0) return [];
  const totalCents = Math.round((Number(total) || 0) * 100);
  const wSum = weights.reduce((s, w) => s + (Number(w) || 0), 0);
  const ideal = weights.map((w) =>
    wSum > 0 ? (totalCents * (Number(w) || 0)) / wSum : totalCents / n,
  );
  const base = ideal.map((v) => Math.floor(v));
  let remainder = totalCents - base.reduce((s, c) => s + c, 0);
  const order = ideal
    .map((v, i) => ({ i, frac: v - base[i] }))
    .sort((a, b) => b.frac - a.frac);
  for (let k = 0; remainder > 0 && k < n; k += 1, remainder -= 1) {
    base[order[k].i] += 1;
  }
  return base.map((c) => c / 100);
}

/**
 * Distribute a session-level grandTotal and total discount across the session's
 * orders proportional to each order's raw subtotal. Per-order parts sum exactly
 * to the session figures — correct for flat/capped session discounts (a per-order
 * recompute would multiply a flat discount by the number of rounds).
 * Returns [{ _id, total, discountAmount }] aligned to `orders`.
 */
export function distributeSessionTotals(orders, grandTotal, totalDiscount) {
  const list = orders || [];
  const weights = list.map((o) => orderRawSubtotal(o));
  const totals = allocateByWeight(weights, grandTotal);
  const discounts = allocateByWeight(weights, totalDiscount);
  return list.map((o, i) => ({
    _id: o._id,
    total: totals[i],
    discountAmount: discounts[i],
  }));
}

/**
 * Normalize a discount type to the canonical vocabulary ('fixed' | 'percentage').
 * Discount PRESETS (Restaurant.settings.discounts) use 'flat'/'percent' and the
 * client forwards them raw — without normalization they fail the
 * ManualDiscountSchema enum and apply ₹0 in the bill math below.
 */
export function normalizeDiscountType(type) {
  if (type === 'flat') return 'fixed';
  if (type === 'percent') return 'percentage';
  return type;
}

/** Offer discount for one order, capped to that order's raw subtotal. */
export function cappedOfferDiscountForOrder(order) {
  const raw = orderRawSubtotal(order);
  const amt = Number(order?.appliedOffer?.discountAmount) || 0;
  return Math.min(Math.max(0, amt), raw);
}

/** Combo discount for one order, capped to that order's raw subtotal. */
export function cappedComboDiscountForOrder(order) {
  const raw = orderRawSubtotal(order);
  const amt = Array.isArray(order?.appliedCombos)
    ? order.appliedCombos.reduce((s, c) => s + (Number(c?.discountAmount) || 0), 0)
    : 0;
  return Math.min(Math.max(0, amt), raw);
}

/**
 * Compute full session bill breakdown.
 * @param {object|null} session - TableSession doc (needs manualDiscount if any)
 * @param {object[]} orders - Order docs with items, appliedOffer
 * @param {number|null|undefined} gstRatePercent - restaurant GST % (e.g. 5)
 */
export function computeSessionBill(session, orders, gstRatePercent) {
  const replaced = session?.manualDiscount?.replacedOffer === true;

  // 1. Per-order offer capping + replacedOffer rule — stays here (session-aware).
  //    Cancelled orders contribute neither items nor offer discounts.
  //    Auto-combos are always-on (not "the offer"), so they apply even when a
  //    session manual discount replaced the manual offer.
  let offerDiscountTotal = 0;
  for (const o of orders || []) {
    if (o?.status === 'cancelled') continue;
    if (!replaced) offerDiscountTotal += cappedOfferDiscountForOrder(o);
    offerDiscountTotal += cappedComboDiscountForOrder(o);
  }

  // 2. Translate session manualDiscount → flat amount using legacy semantics
  //    (fixed | percentage with integer rounding | fallback to persisted amount).
  //    Pre-computing here lets us pass a 'flat' value into computeBill while
  //    preserving byte-identical behavior with previous releases.
  const rawSubtotal = ordersRawSubtotal(orders);
  const subtotalAfterOffers = Math.max(0, rawSubtotal - offerDiscountTotal);
  let manualDiscountAmount = 0;
  const md = session?.manualDiscount;
  if (md && subtotalAfterOffers > 0) {
    const type = normalizeDiscountType(md.discountType || md.type);
    const value = Number(md.value);
    if (type === 'percentage' && Number.isFinite(value)) {
      const v = Math.min(100, Math.max(0, value));
      manualDiscountAmount = Math.round((subtotalAfterOffers * v) / 100);
      // "10% up to ₹100" presets carry maxAmount — cap the percentage there.
      const cap = Number(md.maxAmount);
      if (Number.isFinite(cap) && cap > 0) manualDiscountAmount = Math.min(manualDiscountAmount, cap);
    } else if (type === 'fixed' && Number.isFinite(value)) {
      manualDiscountAmount = Math.max(0, value);
    } else if (Number.isFinite(Number(md.amount)) && Number(md.amount) > 0) {
      // Fallback: trust persisted amount if type/value missing (e.g. legacy)
      manualDiscountAmount = Math.max(0, Number(md.amount));
    }
    manualDiscountAmount = Math.min(manualDiscountAmount, subtotalAfterOffers);
  }

  // 3. Delegate subtotal / taxable / grandTotal to the shared primitive.
  //    Build one computeBill item per non-voided order line.
  //    Also collect charges from every non-cancelled order.
  const items = [];
  const charges = [];
  for (const o of orders || []) {
    if (o?.status === 'cancelled') continue;
    for (const it of o?.items || []) {
      if (isItemVoided(it)) continue;
      items.push({ qty: Number(it.quantity) || 0, unitPrice: Number(it.price) || 0, taxExempt: it.taxExempt === true });
    }
    for (const c of o?.charges || []) {
      charges.push({ name: c.name, amount: Number(c.amount) || 0 });
    }
  }
  const bill = computeBill({
    items,
    gstRatePercent: gstRatePercent != null ? Number(gstRatePercent) : 0,
    manualDiscount: manualDiscountAmount > 0
      ? { type: 'flat', value: manualDiscountAmount }
      : null,
    offerDiscounts: offerDiscountTotal > 0
      ? [{ name: 'offers', amount: offerDiscountTotal }]
      : [],
    charges,
  });

  const taxableValue = bill.taxableAmount;

  // 4. CGST/SGST split using the legacy un-rounded formula. Preserves the
  //    historical invariant cgst + sgst === totalTax exactly, and keeps the
  //    cloud's persisted bill snapshots byte-identical to pre-refactor.
  //    taxableValue now includes chargesTotal (via bill.taxableAmount).
  //    grandTotal is the nearest-rupee-rounded value from computeBill.
  const gstRate = gstRatePercent != null ? Number(gstRatePercent) : 0;
  let gstBreakdown;
  if (gstRate > 0 && taxableValue > 0) {
    const halfRate = gstRate / 2;
    const cgstAmount = (taxableValue * halfRate) / 100;
    const sgstAmount = (taxableValue * halfRate) / 100;
    const totalTax = cgstAmount + sgstAmount;
    gstBreakdown = {
      taxableValue,
      cgstPercent: halfRate,
      sgstPercent: halfRate,
      cgstAmount,
      sgstAmount,
      totalTax,
      grandTotal: bill.grandTotal,
    };
  } else {
    gstBreakdown = {
      taxableValue,
      cgstPercent: 0,
      sgstPercent: 0,
      cgstAmount: 0,
      sgstAmount: 0,
      totalTax: 0,
      grandTotal: bill.grandTotal,
    };
  }

  return {
    rawSubtotal,
    offerDiscountTotal,
    subtotalAfterOffers,
    manualDiscountAmount,
    manualDiscountLabel: (md?.name || md?.reasonNote || '').toString().slice(0, 40) || null,
    replacedOfferApplied: replaced,
    charges,
    chargesTotal: bill.chargesTotal,
    roundOff: bill.roundOff,
    ...gstBreakdown,
  };
}

/** Single item safe for customer JSON (no voided, no billAdjustment). */
export function sanitizeItemForCustomer(item) {
  if (!item || isItemVoided(item)) return null;
  return {
    name: item.name,
    quantity: item.quantity,
    price: item.price,
    variantLabel: item.variantLabel,
    variantKey: item.variantKey,
    instructions: item.instructions,
    selectedModifiers: item.selectedModifiers,
    isCombo: item.isCombo,
    comboSelections: item.comboSelections,
  };
}

/** Orders with customer-visible items only; strips internal fields. */
export function sanitizeOrdersForCustomer(orders) {
  return (orders || []).map((o) => {
    const items = (o.items || []).map(sanitizeItemForCustomer).filter(Boolean);
    const subtotal = items.reduce((s, it) => s + (Number(it.quantity) || 0) * (Number(it.price) || 0), 0);
    return {
      _id: o._id,
      orderNumber: o.orderNumber,
      createdAt: o.createdAt,
      items,
      subtotal,
      total: o.total,
    };
  });
}

/**
 * Recalculate order.subtotal and order.total after item edits (pre-GST; offers applied at order level).
 */
export function recomputeOrderMoneyFields(order, sessionReplacedOffer = false) {
  const raw = orderRawSubtotal(order);
  let discount = 0;
  if (!sessionReplacedOffer && order.appliedOffer?.discountAmount != null) {
    discount = Math.min(Number(order.appliedOffer.discountAmount) || 0, raw);
  }
  return {
    subtotal: raw,
    total: Math.max(0, raw - discount),
  };
}
