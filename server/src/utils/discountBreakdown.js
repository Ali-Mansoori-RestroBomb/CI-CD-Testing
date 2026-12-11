import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Offer from '../models/Offer.js';
import { LIVE_STATUSES } from './orderRollup.js';
import { allocateByWeight } from '../services/sessionBill.service.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const UNNAMED_MANUAL = 'Manual discount';

/**
 * Every rupee discounted in a window, split by HOW it was given.
 *
 * Reads `Order.discountAmount` over LIVE_STATUSES — the same source as
 * `computeDiscountReport` (and so the Master Register's Discounts panel), which is the
 * only field that reconciles to money actually forgone: for dine-in the session-level
 * discount is already distributed across the session's orders.
 *
 * Each order's discount is partitioned into three buckets, so the row totals always sum
 * back to the order's `discountAmount`:
 *
 *   offer   → appliedOffer.discountAmount           (grouped per offer)
 *   combo   → Σ appliedCombos[].discountAmount      (grouped per combo offer)
 *   manual  → whatever is left                      (grouped by manualDiscount.name)
 *
 * The manual bucket is deliberately a REMAINDER rather than a re-reading of
 * `manualDiscount.value` — percentage presets, caps and free bills all resolve to
 * different rupee amounts at settle, and only the remainder is guaranteed to tally.
 * Free bills need no special case: the 90th-Customer promotion writes a 100%
 * manualDiscount already named for itself.
 *
 * A bill that used more than one mechanism contributes its `total` to EVERY row it
 * touched — discounts never double-count, revenue is shared. Callers surface that.
 *
 * @param {import('mongoose').Types.ObjectId|string} restaurantId
 * @param {{start: Date, end: Date}} window
 * @returns {Promise<Array<{key,kind,offerId,label,code,redemptions,discountGiven,revenue}>>}
 */
export async function computeDiscountBreakdown(restaurantId, { start, end }) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const orders = await Order.find({
    restaurantId: rid,
    createdAt: { $gte: start, $lt: end },
    status: { $in: LIVE_STATUSES },
    discountAmount: { $gt: 0 },
  }).select('total discountAmount appliedOffer appliedCombos manualDiscount').lean();
  if (!orders.length) return [];

  const rows = new Map();
  const add = (key, seed, discount, revenue) => {
    if (!(discount > 0)) return;
    const row = rows.get(key) || { ...seed, redemptions: 0, discountGiven: 0, revenue: 0 };
    row.redemptions += 1;
    row.discountGiven = round2(row.discountGiven + discount);
    row.revenue = round2(row.revenue + revenue);
    rows.set(key, row);
  };

  for (const o of orders) {
    const total = Number(o.total) || 0;
    const discount = round2(o.discountAmount);

    // Named parts, in priority order. These can over-state the bill: a combo order stamps
    // BOTH appliedOffer and appliedCombos for the same offer, and a stale appliedOffer can
    // outlive a later re-price. Whenever they exceed the settled discountAmount they are
    // scaled back to fit, so the buckets always partition the money actually forgone.
    const parts = [];
    const offerAmt = Math.max(0, Number(o.appliedOffer?.discountAmount) || 0);
    if (offerAmt > 0) {
      const id = o.appliedOffer.offerId ? String(o.appliedOffer.offerId) : `label:${o.appliedOffer.label || ''}`;
      parts.push({
        amount: offerAmt,
        seed: {
          key: `offer:${id}`, kind: 'offer',
          offerId: o.appliedOffer.offerId ? String(o.appliedOffer.offerId) : null,
          label: o.appliedOffer.label || 'Offer', code: o.appliedOffer.code || null,
        },
      });
    }
    for (const c of (o.appliedCombos || [])) {
      const amount = Number(c?.discountAmount) || 0;
      if (!(amount > 0)) continue;
      const id = c.offerId ? String(c.offerId) : `label:${c.label || ''}`;
      parts.push({
        amount,
        seed: {
          key: `combo:${id}`, kind: 'combo',
          offerId: c.offerId ? String(c.offerId) : null,
          label: `Combo: ${c.label || 'Combo'}`, code: null,
        },
      });
    }

    const namedTotal = round2(parts.reduce((s, p) => s + p.amount, 0));
    const amounts = namedTotal > discount
      ? allocateByWeight(parts.map((p) => p.amount), discount)  // largest-remainder → sums to discount
      : parts.map((p) => p.amount);
    parts.forEach((p, i) => add(p.seed.key, p.seed, amounts[i], total));

    // Whatever the named parts did not account for was given by hand — a preset, an
    // owner comp, or a free bill. Derived as a remainder rather than re-read from
    // manualDiscount.value, because percentages, caps and free bills only resolve to
    // rupees at settle.
    const manualAmt = round2(Math.max(0, discount - Math.min(namedTotal, discount)));
    if (manualAmt > 0) {
      const name = (o.manualDiscount?.name || o.manualDiscount?.reasonNote || '').toString().trim() || UNNAMED_MANUAL;
      add(`manual:${name}`, { key: `manual:${name}`, kind: 'manual', offerId: null, label: name, code: null }, manualAmt, total);
    }
  }

  // Prefer the offer's current label/code over the copy stamped on the order.
  const offerIds = [...rows.values()].map((r) => r.offerId).filter(Boolean);
  if (offerIds.length) {
    const live = await Offer.find({ _id: { $in: offerIds } }).select('label code').lean();
    const byId = new Map(live.map((o) => [String(o._id), o]));
    for (const row of rows.values()) {
      const o = row.offerId && byId.get(row.offerId);
      if (!o) continue;
      row.label = row.kind === 'combo' ? `Combo: ${o.label}` : o.label;
      row.code = row.kind === 'combo' ? null : (o.code || null);
    }
  }

  return [...rows.values()].sort((a, b) => b.discountGiven - a.discountGiven);
}
