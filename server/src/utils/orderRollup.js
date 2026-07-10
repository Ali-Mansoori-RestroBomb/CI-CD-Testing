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
export const BILL_KEY_EXPR = {
  $cond: [
    {
      $and: [
        { $ne: ['$sessionId', null] },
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
