/**
 * Keep a dine-in session's per-round order totals in step with its ONE bill.
 *
 * A table's rounds are separate Order documents but a single bill. GST therefore
 * has to be charged once on the whole session, not once per round — two ₹10
 * rounds taxed separately come to ₹11 + ₹11 = ₹22, while the bill the customer
 * actually pays is ₹21. The session bill was always computed correctly; what
 * drifted was the per-round `order.total`, which is what the Orders page (merged
 * row), the orders summary and every revenue rollup add up.
 *
 * So: compute the bill once over every live round, then distribute the grand
 * total back across those rounds in proportion to their raw subtotal. The parts
 * sum EXACTLY to the session figure (largest-remainder), which is also why a
 * round's share can carry paise — it is a share of one bill, not a bill of its
 * own.
 *
 * markBillDone has always done this at settle. This runs it at the other moments
 * the session's shape changes: a round added, an item voided or re-quantified.
 */
import Order from '../models/Order.js';
import TableSession from '../models/TableSession.js';
import { computeSessionBill, distributeSessionTotals } from './sessionBill.service.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** Statuses that carry no items toward the bill. */
const DEAD = ['cancelled', 'rejected'];

/**
 * Recompute a session's bill and push each round's share onto its Order.
 *
 * @returns {Promise<object|null>} the session bill, or null when there is nothing to bill
 */
export async function resyncSessionOrderTotals(restaurantId, sessionId, gstRatePercent) {
  if (!sessionId) return null;

  const [session, orders] = await Promise.all([
    TableSession.findById(sessionId).lean(),
    Order.find({ restaurantId, sessionId, status: { $nin: DEAD } })
      .select('items charges appliedOffer appliedCombos manualDiscount subtotal total status')
      .lean(),
  ]);
  if (!orders.length) return null;

  const bill = computeSessionBill(session || {}, orders, gstRatePercent);
  const discountTotal = round2((bill.offerDiscountTotal || 0) + (bill.manualDiscountAmount || 0));
  const parts = distributeSessionTotals(orders, bill.grandTotal, discountTotal);

  // roundOff belongs to the BILL, not to a round: put the whole bill's rounding on
  // the first round and zero the rest, so Σ roundOff over a period equals the
  // rounding actually applied. It used to keep each round's punch-time value, which
  // is why Sales' "item sales + GST + round-off" did not add up to net sales.
  await Order.bulkWrite(
    parts.map((p, i) => ({
      updateOne: {
        filter: { _id: p._id },
        update: { $set: { total: p.total, discountAmount: p.discountAmount, roundOff: i === 0 ? bill.roundOff : 0 } },
      },
    })),
    { ordered: false },
  );

  return bill;
}
