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
 * A won claim is a PROMISE to restore, so it has to be given back when the restore
 * does not happen — see `withWholeOrderRestoreClaim`, which is what call sites use.
 *
 * @param {{ _id?: any, source?: string, stockAppliedAt?: Date }} order
 * @returns {Promise<Date|null>} the stamp written, or null if the claim was lost
 */
export async function claimWholeOrderRestore(order) {
  if (!order?._id) return null;

  // Restoring what was never deducted inflates stock. An aggregator arrival can
  // fail its deduction (a DB blip mid-recipe-lookup) and still create the order,
  // because losing the order is worse than losing the number — so a later
  // rejection would hand back 8 against an opening of 20 and leave 28.
  if (AGGREGATOR_SOURCES.has(String(order.source || '').toLowerCase()) && !order.stockAppliedAt) {
    return null;
  }

  const stamp = new Date();
  const claimed = await Order.findOneAndUpdate(
    { _id: order._id, stockRestoredAt: null },
    { $set: { stockRestoredAt: stamp } },
    { new: true, projection: { _id: 1 } },
  );
  return claimed ? stamp : null;
}

/**
 * Hand the claim back after a restore that did not happen.
 *
 * The stamp went on BEFORE the restore ran, which is what makes the claim
 * race-safe — a second death path has to lose it while the first is still
 * working. But the ledger writes first and the stock cache second, so a
 * transient failure mid-restore leaves nothing moved, an alert raised, and the
 * claim consumed: the operator cancels for real a moment later, this returns
 * false, and the deducted stock is never given back. Spec §6 calls a failure
 * "visible and retryable" and it was neither — there was no retry, and nothing
 * could win the claim to perform one.
 *
 * Conditional on the stamp this caller wrote, so releasing stays as race-safe as
 * claiming: it can only clear its OWN mark, never a claim some other path has
 * since won. Failing to release is logged and swallowed — the caller is already
 * unwinding one failure and a second must not replace it.
 *
 * @param {{ _id?: any }} order
 * @param {Date} stamp - the value returned by `claimWholeOrderRestore`
 */
export async function releaseWholeOrderRestore(order, stamp) {
  if (!order?._id || !stamp) return;
  try {
    await Order.updateOne(
      { _id: order._id, stockRestoredAt: stamp },
      { $set: { stockRestoredAt: null } },
    );
  } catch (err) {
    console.error('[orderStockClaim] could not release the restore claim:', err.message);
  }
}

/**
 * Claim, restore, and release the claim if the restore throws.
 *
 * The shape every call site wants, and the only one that cannot be got wrong:
 * claiming and releasing are two halves of one decision, and three controllers
 * writing that pairing by hand is three chances to write only the first half.
 *
 * `fn` is NOT run when the claim is lost — that is the whole point of the claim
 * — and its error is rethrown after the release, so each caller keeps deciding
 * for itself whether a stock failure should surface (the drawer swallows it, a
 * round-add must not).
 *
 * @param {{ _id?: any, source?: string, stockAppliedAt?: Date }} order
 * @param {() => Promise<any>} fn - performs the restore
 * @returns {Promise<boolean>} true if the restore ran and completed
 */
export async function withWholeOrderRestoreClaim(order, fn) {
  const stamp = await claimWholeOrderRestore(order);
  if (!stamp) return false;
  try {
    await fn();
    return true;
  } catch (err) {
    await releaseWholeOrderRestore(order, stamp);
    throw err;
  }
}
