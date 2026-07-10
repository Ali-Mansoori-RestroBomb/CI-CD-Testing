/**
 * Today's Report — dashboard operational truth (owner + manager).
 *
 * One aggregation returns:
 *   - totals (orders, revenue, aov, cancelled, cancelledAmount, coversEstimate)
 *   - pipeline (received, preparing, ready) — live, matches pipeline-counts
 *   - byChannel (dine_in / delivery / counter / room)
 *   - byPayment (cash / upi / card / online / unpaid)
 *   - byTimeSlot (breakfast / lunch / dinner / late_night)
 *   - hourly (24 entries, 0-23)
 *   - topItems (top 5 by qty with revenue)
 *   - deliveryAvgMinutes (when any delivered order has delivery.deliveredAt — wired
 *     now so Phase 2 cloud-kitchen layout can use it without another aggregation)
 *
 * Revenue includes in-flight orders (received/preparing/ready/served/delivered/out_for_delivery).
 * Cancelled is excluded from revenue and exposed separately.
 * Placeholder / test orders are filtered (isPlaceholder / isDummy — tolerated even though
 * the Order schema doesn't define them today — future-proofing the filter).
 *
 * Timezone: restaurant.settings.timezone or 'Asia/Kolkata'.
 * Window: ?preset=<today|yesterday|this_week|this_month|last_7|last_30> | ?from&?to | ?date | default today.
 * Auth: requireOwnerOrManager. No plan gate.
 */

import mongoose from 'mongoose';
import Order from '../models/Order.js';
import TableSession from '../models/TableSession.js';
import Restaurant from '../models/Restaurant.js';
import { dateRangeInTZ } from '../utils/dateRange.js';
import { businessDayKey } from '../utils/analyticsPeriod.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';
import { LIVE_STATUSES, billKeyAddFields } from '../utils/orderRollup.js';

const isYmd = (s) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  return m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/** Add n calendar days to a 'YYYY-MM-DD' string (pure date math, TZ-agnostic). */
function addDaysStr(ymd, n) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}
/** Monday of the week containing ymd. */
function startOfWeekStr(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const back = (dt.getUTCDay() + 6) % 7; // days since Monday (Mon=0 … Sun=6)
  dt.setUTCDate(dt.getUTCDate() - back);
  return dt.toISOString().slice(0, 10);
}
function startOfMonthStr(ymd) {
  return `${ymd.slice(0, 8)}01`;
}
function endOfMonthStr(ymd) {
  const [y, m] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); // day 0 of next month
}
function diffDaysInclusive(fromYmd, toYmd) {
  const a = Date.parse(`${fromYmd}T00:00:00Z`);
  const b = Date.parse(`${toYmd}T00:00:00Z`);
  return Math.round((b - a) / 86400000) + 1;
}

const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
/** Human label for a window. Full calendar month → "May 2026". */
function rangeLabel(fromYmd, toYmd) {
  const [fy, fm, fd] = fromYmd.split('-').map(Number);
  const [ty, tm, td] = toYmd.split('-').map(Number);
  if (fromYmd === toYmd) return `${fd} ${MONTHS[fm - 1]} ${fy}`;
  if (fd === 1 && toYmd === endOfMonthStr(fromYmd) && fy === ty && fm === tm) return `${MONTHS[fm - 1]} ${fy}`;
  if (fy === ty && fm === tm) return `${fd}–${td} ${MONTHS[fm - 1]} ${fy}`;
  if (fy === ty) return `${fd} ${MONTHS[fm - 1]} – ${td} ${MONTHS[tm - 1]} ${fy}`;
  return `${fd} ${MONTHS[fm - 1]} ${fy} – ${td} ${MONTHS[tm - 1]} ${ty}`;
}

const PRESET_LABELS = {
  today: 'Today', yesterday: 'Yesterday', this_week: 'This week',
  this_month: 'This month', last_7: 'Last 7 days', last_30: 'Last 30 days',
};
const PRESETS = new Set(Object.keys(PRESET_LABELS));
const MAX_RANGE_DAYS = 92; // ~1 quarter; caps aggregation cost on this un-gated endpoint

/** Compute UTC [start,end), validate span, derive days/isLive. Returns { error } on bad input. */
function finalizeWindow({ fromYmd, toYmd, mode, preset, label }, timezone, today, offset = 0) {
  const { start } = dateRangeInTZ(fromYmd, timezone, undefined, offset);
  const { end } = dateRangeInTZ(toYmd, timezone, undefined, offset);
  if (!(start instanceof Date) || Number.isNaN(start.getTime()) ||
      !(end instanceof Date) || Number.isNaN(end.getTime())) {
    return { error: 'Invalid date' };
  }
  const days = diffDaysInclusive(fromYmd, toYmd);
  if (days > MAX_RANGE_DAYS) return { error: `Range too large — max ${MAX_RANGE_DAYS} days` };
  const now = Date.now();
  const isLive = start.getTime() <= now && now < end.getTime();
  return { start, end, fromYmd, toYmd, mode, preset: preset || null, label, days, isLive, today };
}

/**
 * Resolve the report window from query params.
 * Priority: preset > from/to > date > default(today). All "now" math is in restaurant TZ.
 * Returns { error } on bad input, else { start, end, fromYmd, toYmd, mode, preset, label, days, isLive, today }.
 */
export function resolveWindow(query, timezone, offset = 0) {
  // "today" is the current BUSINESS day (businessDayStart / operating-hours aware),
  // not the calendar date — so late-night hours (e.g. an outlet whose day starts at
  // 17:00) still resolve to the evening's session, not an empty future window.
  // With offset 0 this is identical to the calendar date.
  const today = businessDayKey(new Date(), timezone, offset);

  if (query.preset != null && String(query.preset).trim() !== '') {
    const preset = String(query.preset).trim();
    if (!PRESETS.has(preset)) return { error: 'Invalid preset' };
    let fromYmd, toYmd, mode = 'range';
    switch (preset) {
      case 'today':      fromYmd = today;                 toYmd = today;   mode = 'day'; break;
      case 'yesterday':  fromYmd = addDaysStr(today, -1); toYmd = fromYmd; mode = 'day'; break;
      case 'this_week':  fromYmd = startOfWeekStr(today);  toYmd = today; break;
      case 'this_month': fromYmd = startOfMonthStr(today); toYmd = today; break;
      case 'last_7':     fromYmd = addDaysStr(today, -6);  toYmd = today; break;
      case 'last_30':    fromYmd = addDaysStr(today, -29); toYmd = today; break;
    }
    return finalizeWindow({ fromYmd, toYmd, mode, preset, label: PRESET_LABELS[preset] }, timezone, today, offset);
  }

  if (query.from != null || query.to != null) {
    const fromYmd = String(query.from || '').trim();
    const toYmd = String(query.to || '').trim();
    if (!fromYmd || !toYmd) return { error: 'Both from and to are required (YYYY-MM-DD)' };
    if (!isYmd(fromYmd) || !isYmd(toYmd)) return { error: 'Invalid date — expected YYYY-MM-DD' };
    if (fromYmd > toYmd) return { error: 'from must be on or before to' };
    const mode = fromYmd === toYmd ? 'day' : 'range';
    return finalizeWindow({ fromYmd, toYmd, mode, preset: null, label: rangeLabel(fromYmd, toYmd) }, timezone, today, offset);
  }

  if (query.date != null && String(query.date).trim() !== '') {
    const d = String(query.date).trim();
    if (!isYmd(d)) return { error: 'Invalid date — expected YYYY-MM-DD' };
    return finalizeWindow({ fromYmd: d, toYmd: d, mode: 'day', preset: null, label: rangeLabel(d, d) }, timezone, today, offset);
  }

  return finalizeWindow({ fromYmd: today, toYmd: today, mode: 'day', preset: 'today', label: 'Today' }, timezone, today, offset);
}

// LIVE_STATUSES now lives in ../utils/orderRollup.js (shared with the Orders-page summary
// so both pages agree on what counts as a real order).
/** Pipeline chip statuses (match pipeline-counts, excludes pending_approval / rejected). */
const PIPELINE_STATUSES = ['received', 'preparing', 'ready'];

function assertAccess(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user?.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

/**
 * GET /api/v1/restaurants/:restaurantId/orders/today-summary
 */
export async function getTodaySummary(req, res, next) {
  try {
    const restaurantId = assertAccess(req);

    const restaurant = await Restaurant.findById(restaurantId).select('settings.timezone settings.businessDayStart settings.fastPos.tableTimeLimitMinutes segment').lean();
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    // The IANA timezone lives at settings.timezone (matches inventory/kot/digest/order consumers).
    // The previous top-level restaurant.timezone read never resolved, so this silently always
    // defaulted to Asia/Kolkata and ignored any configured timezone.
    const timezone = (req.query.tz && String(req.query.tz).trim()) || restaurant.settings?.timezone || 'Asia/Kolkata';
    const offset = businessDayOffsetMinutes(restaurant);
    const win = resolveWindow(req.query, timezone, offset);
    if (win.error) {
      return res.status(400).json({ error: win.error });
    }
    const { start, end, fromYmd, toYmd, mode, preset, label, days, isLive, today } = win;

    const restaurantObjectId = new mongoose.Types.ObjectId(restaurantId);

    const baseMatch = {
      restaurantId: restaurantObjectId,
      createdAt: { $gte: start, $lt: end },
      // Exclude placeholder / test orders defensively — no-op today (schema lacks these)
      // but keeps us safe if they're added later via a schema migration.
      isPlaceholder: { $ne: true },
      isDummy: { $ne: true },
      'internal.isInternal': { $ne: true },
    };

    // Build $facet aggregation. Stamp _billKey first so count facets collapse dine-in
    // rounds (which share a TableSession) into one order instead of counting each round.
    const pipeline = [
      { $match: baseMatch },
      billKeyAddFields,
      {
        $facet: {
          // Live order count + revenue at the BILL level (rounds counted once).
          totals: [
            { $match: { status: { $in: LIVE_STATUSES } } },
            { $group: { _id: '$_billKey', total: { $sum: { $ifNull: ['$total', 0] } } } },
            { $group: { _id: null, orders: { $sum: 1 }, revenue: { $sum: '$total' } } },
          ],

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

          // Channel breakdown (live orders only). tableType='room' → room bucket.
          // Bill-level: group by (channel, bill) first so a multi-round bill counts once.
          byChannel: [
            { $match: { status: { $in: LIVE_STATUSES } } },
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

          // Payment breakdown (live only). paymentMethod null → 'unpaid'.
          byPayment: [
            { $match: { status: { $in: LIVE_STATUSES } } },
            {
              $group: {
                _id: { $ifNull: ['$paymentMethod', 'unpaid'] },
                orders: { $sum: 1 },
                revenue: { $sum: { $ifNull: ['$total', 0] } },
              },
            },
          ],

          // Hourly buckets (0-23) in restaurant timezone. Over a multi-day window this is
          // an hour-of-day pattern (totals per hour aggregated across all days in the range).
          hourly: [
            { $match: { status: { $in: LIVE_STATUSES } } },
            {
              $group: {
                _id: { $hour: { date: '$createdAt', timezone } },
                orders: { $sum: 1 },
                revenue: { $sum: { $ifNull: ['$total', 0] } },
              },
            },
          ],

          // Time-slot buckets — derived from the hour in restaurant timezone.
          byTimeSlot: [
            { $match: { status: { $in: LIVE_STATUSES } } },
            {
              $project: {
                total: { $ifNull: ['$total', 0] },
                hour: { $hour: { date: '$createdAt', timezone } },
              },
            },
            {
              $project: {
                total: 1,
                slot: {
                  $switch: {
                    branches: [
                      { case: { $and: [{ $gte: ['$hour', 6] }, { $lt: ['$hour', 11] }] }, then: 'breakfast' },
                      { case: { $and: [{ $gte: ['$hour', 11] }, { $lt: ['$hour', 15] }] }, then: 'lunch' },
                      { case: { $and: [{ $gte: ['$hour', 15] }, { $lt: ['$hour', 21] }] }, then: 'dinner' },
                    ],
                    default: 'late_night',
                  },
                },
              },
            },
            { $group: { _id: '$slot', revenue: { $sum: '$total' } } },
          ],

          // Top 5 items by qty across live orders.
          topItems: [
            { $match: { status: { $in: LIVE_STATUSES } } },
            { $unwind: '$items' },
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

          // Delivery elapsed minutes (received → deliveredAt) for completed deliveries.
          deliveryStats: [
            {
              $match: {
                orderType: 'delivery',
                status: 'delivered',
                'delivery.deliveredAt': { $ne: null },
              },
            },
            {
              $project: {
                minutes: {
                  $divide: [
                    { $subtract: ['$delivery.deliveredAt', '$createdAt'] },
                    1000 * 60,
                  ],
                },
              },
            },
            {
              $group: {
                _id: null,
                avgMinutes: { $avg: '$minutes' },
                count: { $sum: 1 },
              },
            },
          ],
        },
      },
    ];

    // The order aggregate and the covers query are independent → run in parallel.
    const [[agg], sessions] = await Promise.all([
      Order.aggregate(pipeline),
      TableSession.find({
        restaurantId: restaurantObjectId,
        startedAt: { $gte: start, $lt: end },
      }).select('partySize').lean(),
    ]);
    const coversEstimate = sessions.reduce(
      (sum, s) => sum + (Number.isFinite(s.partySize) ? s.partySize : 0),
      0
    );

    // Shape the output —  stable keys + fill gaps so the frontend never has holes.
    const totalsRaw = (agg?.totals?.[0]) || {};
    const cancelledRaw = (agg?.cancelledTotals?.[0]) || {};
    const orders = totalsRaw.orders || 0;
    const revenue = totalsRaw.revenue || 0;
    const totals = {
      orders,
      revenue,
      aov: orders > 0 ? Math.round((revenue / orders) * 100) / 100 : 0,
      cancelled: cancelledRaw.cancelled || 0,
      cancelledAmount: cancelledRaw.cancelledAmount || 0,
      coversEstimate: coversEstimate || 0,
    };

    const pipelineCounts = { received: 0, preparing: 0, ready: 0 };
    for (const row of agg?.pipeline || []) {
      if (row._id && pipelineCounts[row._id] !== undefined) {
        pipelineCounts[row._id] = row.count || 0;
      }
    }

    const channelTemplate = {
      dine_in: { orders: 0, revenue: 0 },
      delivery: { orders: 0, revenue: 0 },
      counter: { orders: 0, revenue: 0 },
      room: { orders: 0, revenue: 0 },
    };
    for (const row of agg?.byChannel || []) {
      const key = row._id || 'dine_in';
      if (!channelTemplate[key]) channelTemplate[key] = { orders: 0, revenue: 0 };
      channelTemplate[key] = { orders: row.orders || 0, revenue: row.revenue || 0 };
    }

    const paymentTemplate = {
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
      if (!paymentTemplate[key]) paymentTemplate[key] = { orders: 0, revenue: 0 };
      paymentTemplate[key].orders += row.orders || 0;
      paymentTemplate[key].revenue += row.revenue || 0;
    }

    const hourly = Array.from({ length: 24 }, (_, h) => ({ hour: h, orders: 0, revenue: 0 }));
    for (const row of agg?.hourly || []) {
      const h = Number(row._id);
      if (h >= 0 && h < 24) {
        hourly[h] = { hour: h, orders: row.orders || 0, revenue: row.revenue || 0 };
      }
    }

    const byTimeSlot = { breakfast: 0, lunch: 0, dinner: 0, late_night: 0 };
    for (const row of agg?.byTimeSlot || []) {
      if (row._id && byTimeSlot[row._id] !== undefined) {
        byTimeSlot[row._id] = row.revenue || 0;
      }
    }

    const topItems = (agg?.topItems || []).map((it) => ({
      menuItemId: it._id?.menuItemId ? String(it._id.menuItemId) : null,
      name: it._id?.name || 'Unknown item',
      qty: it.qty || 0,
      revenue: it.revenue || 0,
    }));

    const deliveryStats = agg?.deliveryStats?.[0] || {};
    const deliveryAvgMinutes = deliveryStats.count
      ? Math.round(deliveryStats.avgMinutes || 0)
      : null;

    // ── Service speed — same timestamps that drive the live spot-map timer ──────
    const tableLimitMin = Number(restaurant.settings?.fastPos?.tableTimeLimitMinutes) || 30;
    // Sessions SETTLED in the window → table turnaround + over-limit + settle responsiveness.
    const settledSessions = await TableSession.find({
      restaurantId: restaurantObjectId,
      endedAt: { $gte: start, $lt: end },
    })
      .select('startedAt endedAt billRequestedAt')
      .lean();
    let turnSum = 0, turnCount = 0, overLimit = 0, billSum = 0, billCount = 0;
    for (const s of settledSessions) {
      if (s.startedAt && s.endedAt) {
        const mins = (new Date(s.endedAt) - new Date(s.startedAt)) / 60000;
        if (mins >= 0) { turnSum += mins; turnCount += 1; if (mins > tableLimitMin) overLimit += 1; }
      }
      if (s.billRequestedAt && s.endedAt) {
        const bmins = (new Date(s.endedAt) - new Date(s.billRequestedAt)) / 60000;
        if (bmins >= 0) { billSum += bmins; billCount += 1; }
      }
    }
    // Actual prep time — orders created in the window that reached "ready".
    const [prepAgg] = await Order.aggregate([
      { $match: { ...baseMatch, status: { $ne: 'cancelled' }, readyAt: { $ne: null } } },
      { $project: { prepMin: { $divide: [{ $subtract: ['$readyAt', '$createdAt'] }, 60000] } } },
      { $match: { prepMin: { $gte: 0 } } },
      { $group: { _id: null, avg: { $avg: '$prepMin' }, count: { $sum: 1 } } },
    ]);
    const serviceSpeed = {
      avgPrepMinutes: prepAgg?.count ? Math.round(prepAgg.avg) : null,
      avgTurnaroundMinutes: turnCount ? Math.round(turnSum / turnCount) : null,
      avgSettleMinutes: billCount ? Math.round(billSum / billCount) : null,
      settledSessions: turnCount,
      overLimitSessions: overLimit,
      overLimitPct: turnCount ? Math.round((overLimit / turnCount) * 100) : null,
      tableTimeLimitMinutes: tableLimitMin,
    };

    res.json({
      date: fromYmd,
      timezone,
      segment: restaurant.segment || null,
      roleView: req.user?.role || null,
      totals,
      pipeline: pipelineCounts,
      byChannel: channelTemplate,
      byPayment: paymentTemplate,
      byTimeSlot,
      hourly,
      topItems,
      deliveryAvgMinutes,
      serviceSpeed,
      meta: { mode, preset, from: fromYmd, to: toYmd, days, label, isLive, today },
    });
  } catch (err) {
    next(err);
  }
}
