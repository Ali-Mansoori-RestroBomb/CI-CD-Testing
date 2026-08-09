import Order from '../../models/Order.js';

/**
 * Sources whose stock this slice started deducting. See `Order.stockAppliedAt`
 * for why only these are gated on a deduction having actually happened.
 */
const AGGREGATOR_SOURCES = new Set(['swiggy', 'zomato']);

/**
 * Claim the one-and-only whole-order stock restore for an order.
 *
 * A bill can die more than once. Drawer Reject restores it, a status PATCH to
 * `cancelled` is accepted on the already-rejected order and parks
 * `dynoStatusCode = 5`, Dyno then reports 6 — and each of those handed the whole
 * bill back again. Reproduced on both engines: a carry bag went 100 → 99 → 100
 * → 101. The claim is a conditional `findOneAndUpdate`, the same first-to-ack
 * pattern `PrintJob` uses in this codebase, so two concurrent death paths cannot
 * both win. `{ stockRestoredAt: null }` matches documents where the field is
 * missing too, so orders written before this field existed still claim cleanly.
 *
 * ONLY whole-order restores go through this. A per-item void or a decrement
 * legitimately restores many times for one order and must never be claimed —
 * doing so would silence every void after the first.
 *
 * @param {{ _id?: any, source?: string, stockAppliedAt?: Date }} order
 * @returns {Promise<boolean>} true if this caller won the claim and should restore
 */
export async function claimWholeOrderRestore(order) {
  if (!order?._id) return false;

  // Restoring what was never deducted inflates stock. An aggregator arrival can
  // fail its deduction (a DB blip mid-recipe-lookup) and still create the order,
  // because losing the order is worse than losing the number — so a later
  // rejection would hand back 8 against an opening of 20 and leave 28.
  if (AGGREGATOR_SOURCES.has(String(order.source || '').toLowerCase()) && !order.stockAppliedAt) {
    return false;
  }

  const claimed = await Order.findOneAndUpdate(
    { _id: order._id, stockRestoredAt: null },
    { $set: { stockRestoredAt: new Date() } },
    { new: true, projection: { _id: 1 } },
  );
  return !!claimed;
}
