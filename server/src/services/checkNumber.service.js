import TableSession from '../models/TableSession.js';

/**
 * Reserve a numbering slot for a punch on a table session.
 * Returns null for the FIRST round (no checkNumber yet) or when there is no session —
 * the caller then creates a normal base order (pre-save assigns ORD-N; checkNumber left null).
 * For a later round, atomically bumps roundCount and returns the suffixed order number.
 */
export async function reserveRoundNumbering(session) {
  if (!session || !session.checkNumber) return null;
  const updated = await TableSession.findOneAndUpdate(
    { _id: session._id },
    { $inc: { roundCount: 1 } },
    { new: true },
  ).lean();
  const roundSeq = updated.roundCount;
  // Later rounds share the bill's daily "Order #" (tokenNumber) — they must NOT draw
  // a new daily token, so the Orders page numbers per bill, not per round. They must
  // also inherit tokenMintedAt (which day that token belongs to), or a rollover mid-bill
  // would leave later rounds looking like they still belong to the old day.
  return {
    orderNumber: `${updated.checkNumber}-${roundSeq}`,
    checkNumber: updated.checkNumber,
    roundSeq,
    tokenNumber: updated.tokenNumber ?? null,
    tokenMintedAt: updated.tokenMintedAt ?? null,
  };
}

/**
 * After a base (first-round) order saves, stamp its number onto the session as the check number.
 * No-op for standalone orders (no session) or a session that already has a check number.
 */
export async function finalizeFirstCheck(session, order) {
  if (!session || session.checkNumber || !order?.orderNumber) return;
  // Also record the base round's daily token as the bill's shared "Order #".
  await TableSession.updateOne(
    // restaurantId (when the session carries it) keeps the shared-read cache
    // invalidation scoped to this restaurant — see services/readCoalescer.js.
    { _id: session._id, checkNumber: null, ...(session.restaurantId ? { restaurantId: session.restaurantId } : {}) },
    { $set: {
      checkNumber: order.orderNumber,
      roundCount: 1,
      tokenNumber: order.tokenNumber ?? null,
      tokenMintedAt: order.tokenMintedAt ?? null,
    } },
  );
}
