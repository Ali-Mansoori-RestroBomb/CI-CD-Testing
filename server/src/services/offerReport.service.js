import Offer from '../models/Offer.js';
import { computeDiscountBreakdown } from '../utils/discountBreakdown.js';

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Single-store discount performance over [start, end).
 *
 * Sourced from orders via `computeDiscountBreakdown`, so it covers EVERY way money was
 * given away — engine offers, combos, manual/preset discounts and free bills — and its
 * total ties to the Master Register's Discounts figure. It used to read OfferRedemption,
 * which sees only offer-engine redemptions and therefore missed roughly half the money
 * (see docs/superpowers/specs/2026-07-29-offers-report-all-discounts-design.md).
 *
 * Note `revenue` is shared: a bill that carried both an offer and a manual discount counts
 * its total under both rows. Discounts never double-count — the buckets partition each
 * order's discountAmount.
 *
 * @param {import('mongoose').Types.ObjectId|string} restaurantId
 * @param {Date} start
 * @param {Date} end
 */
export async function buildOfferReport(restaurantId, start, end) {
  // The offer catalogue lookup below doesn't depend on the discount breakdown —
  // only the later "used vs configured" filter does. Fetch both concurrently.
  const [base, active] = await Promise.all([
    computeDiscountBreakdown(restaurantId, { start, end }),
    Offer.find({ restaurantId, isActive: true }).select('label code').lean(),
  ]);

  const rows = base
    .map((r) => ({
      offerId: r.offerId,
      key: r.key,
      kind: r.kind,
      label: r.label,
      code: r.code || null,
      redemptions: r.redemptions,
      discountGiven: round2(r.discountGiven),
      revenue: round2(r.revenue),
      returnPerRupee: r.discountGiven > 0 ? round2(r.revenue / r.discountGiven) : null,
    }))
    .sort((a, b) => b.redemptions - a.redemptions);

  const totals = rows.reduce(
    (t, r) => ({
      redemptions: t.redemptions + r.redemptions,
      discountGiven: round2(t.discountGiven + r.discountGiven),
      revenue: round2(t.revenue + r.revenue),
    }),
    { redemptions: 0, discountGiven: 0, revenue: 0 },
  );

  // "Configured but unused" is about the offer catalogue, so only offer/combo rows count
  // as usage — a manual discount must never mark a configured offer as used.
  const usedIds = new Set(rows.filter((r) => r.kind !== 'manual' && r.offerId).map((r) => String(r.offerId)));
  const unused = active
    .filter((o) => !usedIds.has(String(o._id)))
    .map((o) => ({ offerId: String(o._id), label: o.label, code: o.code || null }));

  return { rows, totals, unused };
}
