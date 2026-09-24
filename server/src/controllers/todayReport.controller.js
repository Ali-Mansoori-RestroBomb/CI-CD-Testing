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
import Table from '../models/Table.js';
import { splitByZone, emptyZoneSplit } from '../utils/zoneSplit.js';
import Order from '../models/Order.js';
import TableSession from '../models/TableSession.js';
import Restaurant from '../models/Restaurant.js';
import { dateRangeInTZ } from '../utils/dateRange.js';
import { businessDayKey } from '../utils/analyticsPeriod.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';
import { settledMatch } from '../utils/orderRollup.js';
import { computeTodaySummary } from '../utils/todaySummary.js';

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

// Every device on a store's dashboard polls this every 30 s, and a cold run is a
// ~850 ms aggregation (measured on prod 2026-09-19). 15 s of staleness is invisible
// at a 30 s poll. Per-process by design — correct in fork mode and harmless later.
const SUMMARY_TTL_MS = 15_000;
const SUMMARY_CACHE_MAX = 500;
const summaryCache = new Map(); // key -> { expires, body }

export function _clearSummaryCache() { summaryCache.clear(); }

function summaryCacheGet(key) {
  const hit = summaryCache.get(key);
  if (!hit) return null;
  if (hit.expires <= Date.now()) { summaryCache.delete(key); return null; }
  return hit.body;
}

function summaryCacheSet(key, body) {
  if (summaryCache.size >= SUMMARY_CACHE_MAX) summaryCache.delete(summaryCache.keys().next().value);
  summaryCache.set(key, { expires: Date.now() + SUMMARY_TTL_MS, body });
}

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
// so both pages agree on what counts as a real order). Pipeline chip statuses (received/
// preparing/ready) now live in ../utils/todaySummary.js alongside the totals/byChannel/
// byPayment/topItems facets this controller used to compute inline.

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

    // Same fromYmd/toYmd can be reached by different query shapes (no params,
    // ?preset=today, ?date=<todayYmd>) that resolve to identical figures but a
    // different meta.mode/meta.preset/meta.label — TodayReportCard's picker trust
    // check (pickerResolved()) keys off meta.preset, so those must be part of the
    // cache key too, not just the dates.
    const cacheKey = [
      restaurantId, timezone, offset, win.fromYmd, win.toYmd,
      win.mode, win.preset ?? '', win.label, req.user?.role || '',
    ].join('|');
    const cached = summaryCacheGet(cacheKey);
    if (cached) return res.json(cached);

    const restaurantObjectId = new mongoose.Types.ObjectId(restaurantId);

    const matchNoDate = {
      restaurantId: restaurantObjectId,
      // Exclude placeholder / test orders defensively — no-op today (schema lacks these)
      // but keeps us safe if they're added later via a schema migration.
      isPlaceholder: { $ne: true },
      isDummy: { $ne: true },
      'internal.isInternal': { $ne: true },
    };
    const dateRange = { $gte: start, $lt: end };
    const baseMatch = { ...matchNoDate, createdAt: dateRange };

    // Revenue facets — hourly, byTimeSlot — count only what's been PAID, bucketed
    // by WHEN it was paid (payment.paidAt), not punched. "Sales by hour" now means
    // "money collected in that hour", consistent with the headline totals from
    // computeTodaySummary (see settledMatch in ../utils/orderRollup.js).
    const revenueMatch = settledMatch(matchNoDate, dateRange);

    // deliveryStats is an operational fulfillment metric (how long a delivery took
    // to arrive), not revenue — stays on the creation-time window, unaffected.
    //
    // totals/cancelledTotals/pipeline/byChannel/byPayment/topItems are computed by
    // the shared computeTodaySummary() (see ../utils/todaySummary.js) and merged in
    // below — these two aggregates keep only the fields specific to this
    // controller's response shape.
    const [[opAgg], [revAgg], summary, sessions] = await Promise.all([
      Order.aggregate([
        { $match: baseMatch },
        {
          $facet: {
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
      ]),
      Order.aggregate([
        { $match: revenueMatch },
        {
          $facet: {
            // Hourly buckets (0-23) in restaurant timezone, by settlement hour. Over a
            // multi-day window this is an hour-of-day pattern aggregated across the range.
            hourly: [
              {
                $group: {
                  _id: { $hour: { date: '$payment.paidAt', timezone } },
                  orders: { $sum: 1 },
                  revenue: { $sum: { $ifNull: ['$total', 0] } },
                },
              },
            ],

            // Time-slot buckets — derived from the settlement hour in restaurant timezone.
            byTimeSlot: [
              {
                $project: {
                  total: { $ifNull: ['$total', 0] },
                  hour: { $hour: { date: '$payment.paidAt', timezone } },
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
          },
        },
      ]),
      computeTodaySummary(restaurantObjectId, { start, end }),
      TableSession.find({
        restaurantId: restaurantObjectId,
        startedAt: { $gte: start, $lt: end },
      }).select('partySize').lean(),
    ]);
    const agg = { ...opAgg, ...revAgg };
    const coversEstimate = sessions.reduce(
      (sum, s) => sum + (Number.isFinite(s.partySize) ? s.partySize : 0),
      0
    );

    // Shape the output —  stable keys + fill gaps so the frontend never has holes.
    // totals/pipeline/byChannel/byPayment/topItems come from the shared rollup
    // (../utils/todaySummary.js) so the dashboard and the group consolidated view
    // agree on how a "live order" / "bill" / "channel" is counted.
    const totals = { ...summary.totals, coversEstimate: coversEstimate || 0 };
    const pipelineCounts = summary.pipeline;
    const channelTemplate = summary.byChannel;
    const paymentTemplate = summary.byPayment;
    const topItems = summary.topItems;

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

    // ── AC / Non-AC split (#1) ──────────────────────────────────────────────
    // Tables are few, so classify against a pre-fetched id set rather than a
    // $lookup per order. Only computed when the outlet actually has an AC zone —
    // a store with no AC tables gets empty buckets and pays nothing for it.
    let byZone = emptyZoneSplit();
    try {
      const tables = await Table.find({ restaurantId: restaurantObjectId })
        .select('_id isAc').lean();
      const hasAcZone = tables.some((t) => t.isAc);
      if (hasAcZone) {
        const acIds = new Set(tables.filter((t) => t.isAc).map((t) => String(t._id)));
        const allIds = new Set(tables.map((t) => String(t._id)));
        const zoneOrders = await Order.find(revenueMatch)
          .select('tableId total sessionId checkNumber').lean();
        const sessionIds = [...new Set(zoneOrders.map((o) => o.sessionId).filter(Boolean).map(String))];
        const sessions = sessionIds.length
          ? await TableSession.find({ _id: { $in: sessionIds } }).select('_id partySize').lean()
          : [];
        const covers = new Map(sessions.map((x) => [String(x._id), x.partySize]));
        byZone = splitByZone(
          zoneOrders.map((o) => ({ ...o, _billKey: o.checkNumber || o.sessionId || o._id })),
          acIds, allIds, covers
        );
      }
    } catch (e) {
      // A reporting extra must never take down the whole daily report.
      console.error('[today-summary] zone split failed', e.message);
    }

    const body = {
      date: fromYmd,
      timezone,
      segment: restaurant.segment || null,
      roleView: req.user?.role || null,
      totals,
      pipeline: pipelineCounts,
      byChannel: channelTemplate,
      byPayment: paymentTemplate,
      byZone,
      byTimeSlot,
      hourly,
      topItems,
      deliveryAvgMinutes,
      serviceSpeed,
      meta: { mode, preset, from: fromYmd, to: toYmd, days, label, isLive, today },
    };
    summaryCacheSet(cacheKey, body);
    res.json(body);
  } catch (err) {
    next(err);
  }
}
