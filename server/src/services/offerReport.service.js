import Offer from '../models/Offer.js';
import { computeOfferReport } from '../utils/offerReport.js';

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Single-store offer performance over [start, end). Reuses the tested
 * computeOfferReport (OfferRedemption-based, all channels incl. dine-in),
 * adds return-per-rupee, totals, and the list of active offers unused in
 * the window. Read-only.
 *
 * @param {import('mongoose').Types.ObjectId|string} restaurantId
 * @param {Date} start
 * @param {Date} end
 */
export async function buildOfferReport(restaurantId, start, end) {
  const base = await computeOfferReport(restaurantId, { start, end });

  const rows = base
    .map((r) => ({
      offerId: r.offerId,
      label: r.label,
      code: r.code || null,
      redemptions: r.redemptions,
      discountGiven: round2(r.discountGiven),
      revenue: round2(r.revenueOnOffer),
      returnPerRupee: r.discountGiven > 0 ? round2(r.revenueOnOffer / r.discountGiven) : null,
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

  const usedIds = new Set(rows.map((r) => String(r.offerId)));
  const active = await Offer.find({ restaurantId, isActive: true }).select('label code').lean();
  const unused = active
    .filter((o) => !usedIds.has(String(o._id)))
    .map((o) => ({ offerId: String(o._id), label: o.label, code: o.code || null }));

  return { rows, totals, unused };
}
