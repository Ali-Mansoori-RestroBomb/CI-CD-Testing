/**
 * Core per-restaurant "today" rollup shared by the dashboard controller
 * (`todayReport.controller.js`) and the group consolidated dashboard.
 *
 * Extracts the totals/cancelledTotals/pipeline/byChannel/byPayment/topItems
 * facets (and their post-processing) out of the today-report `$facet`
 * aggregation into a reusable, pure function. The caller supplies the
 * already-resolved [start, end) window; hourly/byTimeSlot/serviceSpeed/
 * deliveryStats remain controller-only concerns (not needed by the group
 * rollup).
 */

import mongoose from 'mongoose';
import Order from '../models/Order.js';
import { LIVE_STATUSES, billKeyAddFields, resolveBillKeysInWindow, settledMatch } from './orderRollup.js';
import { tenderProjectStages } from './paymentTender.js';

const PIPELINE_STATUSES = ['received', 'preparing', 'ready'];

/**
 * @param {string|mongoose.Types.ObjectId} restaurantId
 * @param {{ start: Date, end: Date }} window
 * @returns {Promise<{ totals: object, pipeline: object, byChannel: object, byPayment: object, topItems: object[] }>}
 */
export async function computeTodaySummary(restaurantId, { start, end }) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const matchNoDate = {
    restaurantId: rid,
    // Exclude placeholder / test orders defensively — no-op today (schema lacks these)
    // but keeps us safe if they're added later via a schema migration.
    isPlaceholder: { $ne: true },
    isDummy: { $ne: true },
    'internal.isInternal': { $ne: true },
  };
  const dateRange = { $gte: start, $lt: end };

  // Operational facets — pipeline (kitchen chip counts) and cancelledTotals
  // (voided-amount indicator) — answer "what was punched today", not "what
  // did we collect today". They stay on the creation-time bill window: a
  // dine-in bill's rounds can straddle the window boundary (see
  // resolveBillKeysInWindow) — matching each round's own createdAt against
  // [start, end) fragments that one bill across two days' worth of "Today"
  // reports. Resolve which bills genuinely opened in the window, then scope
  // these facets to those bills' rounds, regardless of a given round's own
  // timestamp.
  const billKeys = await resolveBillKeysInWindow(Order, matchNoDate, dateRange);
  const punchMatch = billKeys.length
    ? { ...matchNoDate, $or: [{ sessionId: { $in: billKeys } }, { _id: { $in: billKeys } }] }
    : { ...matchNoDate, _id: { $in: [] } };

  // Revenue facets — totals, byChannel, byPayment, topItems — count only
  // what's been PAID, dated by when (payment.paidAt), not punched (see
  // settledMatch). A running table contributes nothing here until settled;
  // the moment it is, its whole bill counts on the day it was actually paid.
  const revenueMatch = settledMatch(matchNoDate, dateRange);

  const [opAgg, revAgg] = await Promise.all([
    Order.aggregate([
      { $match: punchMatch },
      // Stamp _billKey first so count facets collapse dine-in rounds (which share a
      // TableSession) into one order instead of counting each round.
      billKeyAddFields,
      {
        $facet: {
          // Cancelled breakout stays round-level (a voided-amount indicator, unchanged).
          cancelledTotals: [
            { $match: { status: 'cancelled' } },
            {
              $group: {
                _id: null,
                cancelled: { $sum: 1 },
                cancelledAmount: { $sum: { $ifNull: ['$total', 0] } },
              },
            },
          ],

          // Pipeline (live chip counts)
          pipeline: [
            { $match: { status: { $in: PIPELINE_STATUSES } } },
            { $group: { _id: '$status', count: { $sum: 1 } } },
          ],
        },
      },
    ]),
    Order.aggregate([
      { $match: revenueMatch },
      billKeyAddFields,
      {
        $facet: {
          // Settled order count + revenue at the BILL level (rounds counted once).
          totals: [
            { $group: { _id: '$_billKey', total: { $sum: { $ifNull: ['$total', 0] } } } },
            { $group: { _id: null, orders: { $sum: 1 }, revenue: { $sum: '$total' } } },
          ],

          // Channel breakdown. tableType='room' → room bucket.
          // Bill-level: group by (channel, bill) first so a multi-round bill counts once.
          byChannel: [
            {
              $group: {
                _id: {
                  ch: {
                    $cond: [
                      { $eq: ['$tableType', 'room'] },
                      'room',
                      { $ifNull: ['$orderType', 'dine_in'] },
                    ],
                  },
                  bill: '$_billKey',
                },
                total: { $sum: { $ifNull: ['$total', 0] } },
              },
            },
            {
              $group: {
                _id: '$_id.ch',
                orders: { $sum: 1 },
                revenue: { $sum: '$total' },
              },
            },
          ],

          // Payment breakdown. Split-tender orders distribute their revenue across the
          // methods they were actually paid with (cash/upi/…); non-split fold manual →
          // cash. Bill-level, like totals/byChannel above: a multi-round bill paid the
          // same way throughout must count once here too, not once per round (the
          // mismatch reported live on Jalaram — "Orders: 4" next to "Cash · 10 ord" for
          // the same Today window). A bill whose rounds were genuinely paid through
          // different methods still contributes to each method it used, same as a
          // single split-tender order always has.
          byPayment: [
            ...tenderProjectStages(),
            {
              $group: {
                _id: { method: '$__tenders.method', bill: '$_billKey' },
                revenue: { $sum: '$__tenders.amount' },
              },
            },
            {
              $group: {
                _id: '$_id.method',
                orders: { $sum: 1 },
                revenue: { $sum: '$revenue' },
              },
            },
          ],

          // Top 5 items by qty across settled orders.
          topItems: [
            { $unwind: '$items' },
            // A voided line (BUG-004) is excluded from the bill total (see
            // computeSessionBill / voidOrderItem) but was still counted here —
            // cancelling an item post-settlement never reduced its qty/revenue
            // in the Top Items card, even though the bill itself shrank.
            { $match: { 'items.billAdjustment.voided': { $ne: true } } },
            {
              $group: {
                _id: {
                  menuItemId: '$items.menuItemId',
                  name: '$items.name',
                },
                qty: { $sum: { $ifNull: ['$items.quantity', 0] } },
                revenue: {
                  $sum: {
                    $multiply: [
                      { $ifNull: ['$items.quantity', 0] },
                      { $ifNull: ['$items.price', 0] },
                    ],
                  },
                },
              },
            },
            { $sort: { qty: -1 } },
            { $limit: 5 },
          ],
        },
      },
    ]),
  ]);
  const agg = { ...opAgg?.[0], ...revAgg?.[0] };

  const totalsRaw = agg?.totals?.[0] || {};
  const cancelledRaw = agg?.cancelledTotals?.[0] || {};
  const orders = totalsRaw.orders || 0;
  const revenue = totalsRaw.revenue || 0;
  const totals = {
    orders,
    revenue,
    aov: orders > 0 ? Math.round((revenue / orders) * 100) / 100 : 0,
    cancelled: cancelledRaw.cancelled || 0,
    cancelledAmount: cancelledRaw.cancelledAmount || 0,
  };

  const pipelineCounts = { received: 0, preparing: 0, ready: 0 };
  for (const row of agg?.pipeline || []) {
    if (row._id && pipelineCounts[row._id] !== undefined) {
      pipelineCounts[row._id] = row.count || 0;
    }
  }

  const byChannel = {
    dine_in: { orders: 0, revenue: 0 },
    delivery: { orders: 0, revenue: 0 },
    counter: { orders: 0, revenue: 0 },
    room: { orders: 0, revenue: 0 },
  };
  for (const row of agg?.byChannel || []) {
    const key = row._id || 'dine_in';
    byChannel[key] = { orders: row.orders || 0, revenue: row.revenue || 0 };
  }

  const byPayment = {
    cash: { orders: 0, revenue: 0 },
    upi: { orders: 0, revenue: 0 },
    card: { orders: 0, revenue: 0 },
    online: { orders: 0, revenue: 0 },
    unpaid: { orders: 0, revenue: 0 },
  };
  for (const row of agg?.byPayment || []) {
    let key = row._id || 'unpaid';
    // 'manual' paymentMethod → bucket into cash for display simplicity.
    if (key === 'manual') key = 'cash';
    if (!byPayment[key]) byPayment[key] = { orders: 0, revenue: 0 };
    byPayment[key].orders += row.orders || 0;
    byPayment[key].revenue += row.revenue || 0;
  }

  const topItems = (agg?.topItems || []).map((it) => ({
    menuItemId: it._id?.menuItemId ? String(it._id.menuItemId) : null,
    name: it._id?.name || 'Unknown item',
    qty: it.qty || 0,
    revenue: it.revenue || 0,
  }));

  return { totals, pipeline: pipelineCounts, byChannel, byPayment, topItems };
}
