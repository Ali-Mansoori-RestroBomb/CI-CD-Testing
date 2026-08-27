// Shared order-rollup helpers for owner summaries (Orders page + Dashboard).
//
// Two concepts the summaries must agree on:
//  1. LIVE_STATUSES — the statuses that count as a real, non-voided order. Cancelled
//     and rejected orders are excluded from order counts + revenue.
//  2. A "bill" — dine-in / room orders are punched in multiple "rounds" that all share
//     one TableSession; they are ONE logical order. Every other order (counter,
//     delivery) is its own bill. BILL_KEY_EXPR collapses rounds to one key per bill so
//     count metrics don't inflate with rounds. This mirrors the client's
//     mergeDineInBySession grouping (client/src/pages/owner/OrdersPage.jsx) so the
//     count cards match the merged rows the owner sees.

export const LIVE_STATUSES = [
  'received', 'preparing', 'ready', 'served', 'out_for_delivery', 'delivered',
];

// A round is groupable into its session-bill only when it's dine-in/room AND has a
// sessionId; otherwise the order stands alone (keyed by its own _id).
//
// `$ifNull` before the `$ne`, not a bare `{ $ne: ['$sessionId', null] }`: a field
// reference to a genuinely MISSING key (never set, not even to null) does not
// compare equal to `null` in this aggregation engine, so a bare check wrongly took
// the sessionId branch for such a doc — which itself then evaluates to missing, and
// $addFields silently drops the field rather than writing null. Downstream $group
// buckets that under _id: null, which a naive `.filter(Boolean)` on the group keys
// then discards entirely — the bill vanishes instead of merely mis-grouping.
export const BILL_KEY_EXPR = {
  $cond: [
    {
      $and: [
        { $ne: [{ $ifNull: ['$sessionId', null] }, null] },
        {
          $or: [
            { $eq: ['$orderType', 'dine_in'] },
            { $eq: ['$tableType', 'dine_in'] },
            { $eq: ['$tableType', 'room'] },
          ],
        },
      ],
    },
    '$sessionId',
    '$_id',
  ],
};

// Pipeline stage that stamps `_billKey` on each order so later $group stages can count
// distinct bills. Mount it right after the base $match, before any $facet / $group.
export const billKeyAddFields = { $addFields: { _billKey: BILL_KEY_EXPR } };

/**
 * Which bills genuinely OPENED within [dateRange.$gte, dateRange.$lt)?
 *
 * A dine-in bill's rounds can straddle that boundary — a table seated at 23:51
 * that adds a round at 00:12 is still ONE bill, opened the day before. Matching
 * each ROUND's own createdAt against the range (the naive approach) fragments
 * that bill: the late round looks like a whole "today" bill on its own, while
 * its earlier rounds — and its true day — silently vanish from today's totals
 * and get double-counted as a partial bill on yesterday's.
 *
 * Finds candidates cheaply (an ordinary date match), then re-checks each
 * candidate's TRUE opening time across ALL its rounds, unbounded by the date
 * filter, and keeps only the bills that actually opened here. Returns the list
 * of `_billKey` values (sessionId, or an order's own _id for a non-session
 * order) — feed it back in as `{ $or: [{ sessionId: { $in } }, { _id: { $in } }] }`
 * so every round of a qualifying bill is included regardless of that round's
 * own timestamp.
 */
export async function resolveBillKeysInWindow(Order, matchNoDate, dateRange) {
  const candidates = await Order.aggregate([
    { $match: { ...matchNoDate, createdAt: dateRange } },
    { $addFields: { _billKey: BILL_KEY_EXPR } },
    { $group: { _id: '$_billKey' } },
  ]);
  const candidateKeys = candidates.map((c) => c._id).filter(Boolean);
  if (!candidateKeys.length) return [];
  const verified = await Order.aggregate([
    { $match: { ...matchNoDate, $or: [{ sessionId: { $in: candidateKeys } }, { _id: { $in: candidateKeys } }] } },
    { $addFields: { _billKey: BILL_KEY_EXPR } },
    { $group: { _id: '$_billKey', firstAt: { $min: '$createdAt' } } },
    { $match: { firstAt: dateRange } },
  ]);
  return verified.map((v) => v._id).filter(Boolean);
}
