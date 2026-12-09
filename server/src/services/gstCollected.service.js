/**
 * GST collected over a set of orders — billed the way the customer was billed.
 *
 * The figure used to be derived as a residual (total − taxable − roundOff −
 * delivery). That reads whatever a row's stored discounts fail to explain as tax,
 * and it is simply wrong for a dine-in round: a round's `total` is its
 * proportional SHARE of the whole session bill, not its own subtotal minus its own
 * discounts. A real round — subtotal ₹220, ₹71 offer, total ₹182.81 — produced
 * ₹33.81 of imaginary tax that way.
 *
 * So bill it properly instead, exactly as /reports/gst does for the CA:
 *   - dine-in rounds are grouped by session and billed ONCE per session
 *   - everything else (counter, takeaway, direct delivery) is one bill per order
 * and the CGST + SGST of each bill is summed.
 *
 * This does re-apply the outlet's CURRENT rate, so editing the GST % restates past
 * periods. That is the same trade the GST report already makes, and it is the
 * figure that reconciles with the bills a CA files from.
 */
import TableSession from '../models/TableSession.js';
import { computeSessionBill } from './sessionBill.service.js';

const DEAD = new Set(['cancelled', 'rejected']);

/**
 * @param {object[]} orders  already filtered to the period (and to real sales —
 *                           the caller decides about internal/placeholder rows)
 * @param {number} gstRatePercent
 * @returns {Promise<number>} total tax, rounded to paise
 */
export async function sumGstCollected(orders, gstRatePercent) {
  if (!(Number(gstRatePercent) > 0)) return 0;
  const live = (orders || []).filter((o) => o && !DEAD.has(o.status));
  if (!live.length) return 0;

  const bySession = new Map();
  const standalone = [];
  for (const o of live) {
    if (o.sessionId) {
      const k = String(o.sessionId);
      if (!bySession.has(k)) bySession.set(k, []);
      bySession.get(k).push(o);
    } else {
      standalone.push(o);
    }
  }

  let tax = 0;

  // One bill per standalone order. The order's own manualDiscount is the session
  // proxy — that is what settle bills it with, so it is what the customer paid.
  for (const o of standalone) {
    const proxy = o.manualDiscount ? { manualDiscount: o.manualDiscount } : {};
    tax += computeSessionBill(proxy, [o], gstRatePercent).totalTax || 0;
  }

  // One bill per session, over all of its rounds together.
  const sessionIds = [...bySession.keys()];
  const sessions = sessionIds.length
    ? await TableSession.find({ _id: { $in: sessionIds } }).select('manualDiscount').lean()
    : [];
  const sessionById = new Map(sessions.map((s) => [String(s._id), s]));
  for (const [sid, rounds] of bySession) {
    tax += computeSessionBill(sessionById.get(sid) || {}, rounds, gstRatePercent).totalTax || 0;
  }

  return Math.round(tax * 100) / 100;
}

/** Fields sumGstCollected needs — keep caller projections in step with this. */
export const GST_ORDER_FIELDS = 'status sessionId items charges appliedOffer appliedCombos manualDiscount';
