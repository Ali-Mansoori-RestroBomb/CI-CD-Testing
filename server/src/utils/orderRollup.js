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

/**
 * Revenue counts only what's actually been PAID, dated by when it was paid —
 * not when it was punched. A running table contributes nothing until its
 * bill is settled; the moment it is, the whole bill counts, dated by
 * payment.paidAt's business day, not createdAt's — a table punched at 11:50
 * PM and settled at 12:30 AM the next day is entirely the new day's sales.
 *
 * Needs none of resolveBillKeysInWindow's candidate-then-verify dance:
 * markBillDone / settleCounterOrder / online-prepay all stamp payment.paidAt
 * identically across every round of a bill in ONE atomic update, so a plain
 * match on payment.paidAt falling in the window is correct by construction
 * — there is no way for one round of a settled bill to have a different
 * paidAt than its siblings. Bills still collapse to one row via
 * billKeyAddFields/BILL_KEY_EXPR, same as everywhere else — that's a
 * separate concern (rounds vs. bills), orthogonal to when the bill counts.
 *
 * @param {object} matchNoDate restaurantId + whatever exclusions the caller needs
 * @param {{$gte: Date, $lt: Date}} [dateRange] omit for an all-time match (no window)
 */
export function settledMatch(matchNoDate, dateRange) {
  const match = {
    ...matchNoDate,
    status: { $in: LIVE_STATUSES },
    'payment.status': 'paid',
  };
  if (!dateRange) return match;
  // WHICH DAY a settled bill counts on follows the bill's TOKEN, not the clock
  // reading at the moment cash changed hands. A bill's revenue must land on the
  // same day as the number printed on it — otherwise the owner tallies today's
  // tokens (#1..#47), gets one figure, and the dashboard shows another, with no
  // way to see where the gap came from. Reported live on Jalaram: a ₹9,779 gap
  // that was entirely six tables carried over from the previous night — numbered
  // #206-#211 (yesterday's sequence) but settled after midnight, so a paidAt
  // rule filed them under today while every list still showed them as yesterday's.
  //
  // tokenMintedAt is the business day a bill's CURRENT token belongs to. The
  // rollover cron (runTokenRolloverSweep, cron.service.js) bumps it when it
  // renumbers a still-open table into the new day — so a table that genuinely
  // carries over gets a fresh number AND lands on the new day here, together.
  // One never happens without the other, which is the whole point.
  //
  // Falls back to payment.paidAt when tokenMintedAt is absent, which covers every
  // order predating the field — so historical reports do not move.
  const dayMatch = {
    $or: [
      { tokenMintedAt: dateRange },
      { tokenMintedAt: null, 'payment.paidAt': dateRange },
    ],
  };
  // $and, not a bare $or key: matchNoDate may already own one, and a second
  // top-level $or would silently replace the caller's filter instead of narrowing it.
  match.$and = (matchNoDate.$and || []).concat([dayMatch]);
  return match;
}
