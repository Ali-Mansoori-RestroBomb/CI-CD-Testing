/**
 * Master Register — monthly drawer audit ledger.
 * Spec: docs/superpowers/specs/2026-07-17-master-register-design.md
 *
 * Closed-day cash figures come from the ShiftReport snapshot (the audit
 * record written at day close). Sales / expenses / give-aways are recomputed
 * from Orders/Expenses/TableSessions so the ledger stays complete on days
 * with thin or missing snapshots. All grouping happens in JS with one
 * timezone-aware day-key helper so Mongo pipelines and Intl can't disagree.
 */
import ShiftReport from '../models/ShiftReport.js';
import Order from '../models/Order.js';
import { dateRangeInTZ } from '../utils/dateRange.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';

const LIVE_STATUSES = ['received', 'preparing', 'ready', 'served', 'out_for_delivery', 'delivered'];
const round2 = (n) => Math.round((n || 0) * 100) / 100;

const keyFmtCache = new Map();
function keyFormatter(timeZone) {
  if (!keyFmtCache.has(timeZone)) {
    // en-CA gives YYYY-MM-DD directly
    keyFmtCache.set(timeZone, new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }));
  }
  return keyFmtCache.get(timeZone);
}

/** Business-day key for an instant: shift back by the business-day offset, then format in the restaurant TZ. */
export function jsDayKey(date, timeZone, offsetMinutes) {
  return keyFormatter(timeZone).format(new Date(new Date(date).getTime() - (offsetMinutes || 0) * 60000));
}

function emptyByMethod() {
  return { cash: 0, upi: 0, card: 0, online: 0, unpaid: 0 };
}

function calendarDays(month, timeZone, offsetMinutes, now = new Date()) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate(); // day count of month
  const todayKey = jsDayKey(now, timeZone, offsetMinutes);
  const days = [];
  for (let d = 1; d <= last; d++) {
    const key = `${month}-${String(d).padStart(2, '0')}`;
    if (key > todayKey) break; // omit future days
    days.push(key);
  }
  return days;
}

function mapRound(byMethod) {
  const out = emptyByMethod();
  for (const k of Object.keys(out)) out[k] = round2(byMethod[k] || 0);
  return out;
}

export async function buildMasterRegister(restaurantId, restaurant, month) {
  const timezone = restaurant?.settings?.timezone || 'Asia/Kolkata';
  const offsetMinutes = businessDayOffsetMinutes(restaurant);
  const { start, end } = dateRangeInTZ(month, timezone, 'monthly', offsetMinutes);
  const key = (d) => jsDayKey(d, timezone, offsetMinutes);

  const [shifts, orders] = await Promise.all([
    ShiftReport.find({ restaurantId, shiftDate: { $gte: start, $lt: end } })
      .select('shiftDate openedAt closedAt closedByName openingFloat autoClosed status paymentSummary')
      .sort({ closedAt: 1 }).lean(),
    Order.find({
      restaurantId, createdAt: { $gte: start, $lt: end },
      isPlaceholder: { $ne: true }, isDummy: { $ne: true },
    }).select('createdAt total paymentMethod status internal').lean(),
  ]);

  // ---- group orders by business day -------------------------------------
  const salesByDay = new Map();   // key -> { sales, byMethod, orderCount }
  for (const o of orders) {
    if (o.internal?.isInternal) continue;
    if (!LIVE_STATUSES.includes(o.status)) continue;
    const k = key(o.createdAt);
    const bucket = salesByDay.get(k) || { sales: 0, byMethod: emptyByMethod(), orderCount: 0 };
    const method = o.paymentMethod === 'manual' ? 'cash' : (o.paymentMethod || 'unpaid');
    bucket.sales += o.total || 0;
    bucket.byMethod[method] = (bucket.byMethod[method] || 0) + (o.total || 0);
    bucket.orderCount += 1;
    salesByDay.set(k, bucket);
  }

  // ---- group shifts by business day (anchor: shiftDate) -----------------
  const shiftsByDay = new Map();
  for (const s of shifts) {
    const k = key(s.shiftDate);
    const arr = shiftsByDay.get(k) || [];
    arr.push(s);
    shiftsByDay.set(k, arr);
  }

  // ---- assemble one row per day (extra rows on multi-close days) --------
  const days = [];
  for (const date of calendarDays(month, timezone, offsetMinutes)) {
    const dayShifts = shiftsByDay.get(date) || [];
    const sale = salesByDay.get(date) || null;

    if (dayShifts.length === 0) {
      const neverOpened = !!sale && sale.orderCount > 0;
      days.push({
        date,
        status: neverOpened ? 'never_opened' : 'off',
        flags: { autoClosed: false, neverOpened, floatBreak: false, floatGap: null },
        shiftId: null, closedByName: null, openingFloat: null,
        sales: round2(sale?.sales || 0),
        byMethod: sale ? mapRound(sale.byMethod) : emptyByMethod(),
        orderCount: sale?.orderCount || 0,
        cashExpected: null, cashCounted: null, variance: null,
      });
      continue;
    }

    dayShifts.forEach((s, i) => {
      const cash = s.paymentSummary?.cash || {};
      const autoClosed = !!s.autoClosed;
      const variance = autoClosed ? null : round2(cash.variance || 0);
      days.push({
        date,
        status: autoClosed ? 'not_counted' : (variance !== 0 ? 'variance' : 'clean'),
        flags: { autoClosed, neverOpened: false, floatBreak: false, floatGap: null },
        shiftId: String(s._id),
        closedByName: s.closedByName || null,
        openingFloat: s.openingFloat ?? null,
        // order-derived columns only on the first row of the day → no double counting
        sales: i === 0 ? round2(sale?.sales || 0) : null,
        byMethod: i === 0 ? mapRound(sale?.byMethod || emptyByMethod()) : null,
        orderCount: i === 0 ? (sale?.orderCount || 0) : null,
        cashExpected: round2(cash.expected || 0),
        // autoClosed mirrors expected into actual — that is NOT a real count
        cashCounted: autoClosed ? null : round2(cash.actual || 0),
        variance,
      });
    });
  }

  return { month, timezone, statement: null, days, leaks: null };
}
