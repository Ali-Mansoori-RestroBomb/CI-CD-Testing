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
import Expense from '../models/Expense.js';
import TableSession from '../models/TableSession.js';
import Staff from '../models/Staff.js';
import { dateRangeInTZ } from '../utils/dateRange.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';
import { orderTenderBuckets } from '../utils/paymentTender.js';
import { findCreditPOs } from './creditPOs.service.js';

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

  const [shifts, orders, expenses, discountSessions, creditPOsRaw] = await Promise.all([
    ShiftReport.find({ restaurantId, shiftDate: { $gte: start, $lt: end } })
      .select('shiftDate openedAt closedAt closedByName openingFloat autoClosed status paymentSummary')
      .sort({ closedAt: 1 }).lean(),
    Order.find({
      restaurantId, createdAt: { $gte: start, $lt: end },
      isPlaceholder: { $ne: true }, isDummy: { $ne: true },
    }).select('createdAt total paymentMethod payment.split status internal items').lean(),
    Expense.find({
      restaurantId, occurredAt: { $gte: start, $lt: end },
      'voided.isVoided': { $ne: true }, 'approval.status': 'approved',
    }).select('type amount paymentMode category occurredAt').populate('category', 'name').lean(),
    TableSession.find({
      restaurantId, 'payment.status': 'paid', 'payment.paidAt': { $gte: start, $lt: end },
      discountAmount: { $gt: 0 },
    }).select('discountAmount closedBy payment.paidAt').lean(),
    findCreditPOs(restaurantId, { from: start, to: end }),
  ]);

  // ---- group orders by business day -------------------------------------
  const salesByDay = new Map();   // key -> { sales, byMethod, orderCount }
  for (const o of orders) {
    if (o.internal?.isInternal) continue;
    if (!LIVE_STATUSES.includes(o.status)) continue;
    const k = key(o.createdAt);
    const bucket = salesByDay.get(k) || { sales: 0, byMethod: emptyByMethod(), orderCount: 0 };
    bucket.sales += o.total || 0;
    // Split-aware: distribute the bill's ₹ across the methods it was paid with (folds
    // manual → cash) so cash and digital columns reconcile against the physical drawer.
    for (const t of orderTenderBuckets(o)) {
      bucket.byMethod[t.method] = (bucket.byMethod[t.method] || 0) + (t.amount || 0);
    }
    bucket.orderCount += 1;
    salesByDay.set(k, bucket);
  }

  // ---- money out / give-aways per business day --------------------------
  const zeroOut = () => ({ expCash: 0, expDigital: 0, personalUse: 0, depositsIn: 0, bankOut: 0, discounts: 0, internalMenu: 0, internalCount: 0, cancelledAmount: 0, cancelledCount: 0 });
  const outByDay = new Map();
  const dayOut = (k) => { if (!outByDay.has(k)) outByDay.set(k, zeroOut()); return outByDay.get(k); };
  const bankOutEvents = []; // { at: Date, amount: number } — for the float-continuity pass

  for (const e of expenses) {
    if (e.paymentMode === 'credit') continue;            // udhaar: no money moved — creditPOs panel covers it
    const b = dayOut(key(e.occurredAt));
    const isCash = e.paymentMode === 'cash';
    const isBankDeposit = /bank\s*deposit/i.test(e.category?.name || '');
    if (e.type === 'deposit') b.depositsIn += e.amount;
    else if (e.type === 'withdrawal') {
      if (isBankDeposit) { b.bankOut += e.amount; bankOutEvents.push({ at: e.occurredAt, amount: e.amount }); }
      else b.personalUse += e.amount;
    } else { if (isCash) b.expCash += e.amount; else b.expDigital += e.amount; }
  }
  for (const s of discountSessions) dayOut(key(s.payment.paidAt)).discounts += s.discountAmount || 0;

  const internalByStaff = new Map();
  const internalByReason = new Map();
  const internalByDish = new Map(); // which dishes went out as bogus punches this month
  for (const o of orders) {
    const k = key(o.createdAt);
    if (o.status === 'cancelled') {
      const b = dayOut(k); b.cancelledAmount += o.total || 0; b.cancelledCount += 1; continue;
    }
    if (!o.internal?.isInternal) continue;
    const b = dayOut(k);
    b.internalMenu += o.internal.menuValue || 0; b.internalCount += 1;
    const sName = o.internal.staffName || 'Unknown';
    const st = internalByStaff.get(sName) || { staffName: sName, count: 0, menu: 0, cost: 0 };
    st.count += 1; st.menu += o.internal.menuValue || 0; st.cost += o.internal.costValue || 0;
    internalByStaff.set(sName, st);
    const rName = o.internal.reason || 'other';
    const rr = internalByReason.get(rName) || { reason: rName, count: 0, menu: 0, cost: 0 };
    rr.count += 1; rr.menu += o.internal.menuValue || 0; rr.cost += o.internal.costValue || 0;
    internalByReason.set(rName, rr);
    for (const it of o.items || []) {
      const q = Number(it.quantity) || 0;
      if (!q) continue;
      const dk = it.menuItemId ? String(it.menuItemId) : (it.name || 'Item');
      const dd = internalByDish.get(dk) || { name: it.name || 'Item', count: 0, qty: 0, menu: 0 };
      dd.count += 1; dd.qty += q; dd.menu += (Number(it.price) || 0) * q;
      internalByDish.set(dk, dd);
    }
  }

  // Resolve TableSession.closedBy — it stores req.user.id (the owner account's id equals
  // the restaurant id; staff store their Staff._id) or a literal like 'merge'/'idle_timeout'.
  // Turn those into human names so the leak panel never shows a bare ObjectId.
  const isObjectId = (v) => /^[a-f0-9]{24}$/i.test(v || '');
  const LITERAL_NAMES = { owner: 'Owner', merge: 'Merged bill', idle_timeout: 'Auto-closed', '': 'Unknown' };
  const closerIds = [...new Set(discountSessions.map((s) => s.closedBy).filter(isObjectId))];
  const staffDocs = closerIds.length ? await Staff.find({ _id: { $in: closerIds } }).select('name').lean() : [];
  const staffNameById = new Map(staffDocs.map((s) => [String(s._id), s.name || 'Staff']));
  const resolveCloser = (cb) => {
    if (!cb) return 'Unknown';
    if (staffNameById.has(cb)) return staffNameById.get(cb);
    if (String(restaurantId) === cb) return 'Owner';
    if (LITERAL_NAMES[cb] != null) return LITERAL_NAMES[cb];
    return isObjectId(cb) ? 'Owner' : cb; // unresolved id = owner/removed account
  };

  const discountsByStaff = new Map();
  for (const s of discountSessions) {
    const name = resolveCloser(s.closedBy);
    const d = discountsByStaff.get(name) || { name, amount: 0, bills: 0 };
    d.amount += s.discountAmount || 0; d.bills += 1;
    discountsByStaff.set(name, d);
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
    const o = outByDay.get(date) || zeroOut();
    const outCols = { expCash: round2(o.expCash), expDigital: round2(o.expDigital), personalUse: round2(o.personalUse), depositsIn: round2(o.depositsIn), bankOut: round2(o.bankOut), discounts: round2(o.discounts), internalMenu: round2(o.internalMenu), internalCount: o.internalCount, cancelledAmount: round2(o.cancelledAmount), cancelledCount: o.cancelledCount };
    const nullOutCols = { expCash: null, expDigital: null, personalUse: null, depositsIn: null, bankOut: null, discounts: null, internalMenu: null, internalCount: null, cancelledAmount: null, cancelledCount: null };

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
        supplierPayments: null,
        ...outCols,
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
        // order-derived + out columns only on the first row of the day → no double counting
        sales: i === 0 ? round2(sale?.sales || 0) : null,
        byMethod: i === 0 ? mapRound(sale?.byMethod || emptyByMethod()) : null,
        orderCount: i === 0 ? (sale?.orderCount || 0) : null,
        cashExpected: round2(cash.expected || 0),
        // autoClosed mirrors expected into actual — that is NOT a real count
        cashCounted: autoClosed ? null : round2(cash.actual || 0),
        variance,
        // Cash paid to suppliers from THIS drawer, as saved at its close — per close
        // (not first-row-only like the out columns): each close is its own drawer.
        supplierPayments: round2(cash.supplierPayments || 0),
        ...(i === 0 ? outCols : nullOutCols),
        closedAtForCheck: s.closedAt, openedAtForCheck: s.openedAt,
      });
    });
  }

  // ---- float continuity: cash must survive the night --------------------
  // prev = last row with a REAL count; carry its closedAt + counted forward.
  // Recorded bank deposits between prev close and today's open explain a
  // smaller float; anything else beyond ₹1 is a break.
  let prev = null; // { counted, closedAt }
  for (const d of days) {
    if (d.shiftId && d.openingFloat != null && prev) {
      const banked = bankOutEvents
        .filter((ev) => ev.at > prev.closedAt && (!d.openedAtForCheck || ev.at <= d.openedAtForCheck))
        .reduce((s, ev) => s + ev.amount, 0);
      const expectedFloat = prev.counted - banked;
      const gap = round2(d.openingFloat - expectedFloat);
      if (Math.abs(gap) > 1) { d.flags.floatBreak = true; d.flags.floatGap = gap; }
    }
    if (d.status === 'clean' || d.status === 'variance') prev = { counted: d.cashCounted, closedAt: d.closedAtForCheck };
    else if (d.status === 'not_counted' || d.status === 'never_opened') prev = null; // can't assert across audit gaps
  }

  // ---- statement totals + leak panels -----------------------------------
  const statement = {
    in: { sales: 0, byMethod: emptyByMethod(), depositsIn: 0 },
    out: { expCash: 0, expDigital: 0, personalUse: 0, bankOut: 0, supplierPayments: 0 },
    giveaways: { discounts: 0, internalMenu: 0, internalCount: 0, cancelledAmount: 0, cancelledCount: 0 },
    cashAudit: { expected: 0, counted: 0, variance: 0, daysNotCounted: 0, daysNeverOpened: 0, floatBreaks: 0 },
  };
  for (const d of days) {
    if (d.sales != null) {
      statement.in.sales += d.sales;
      for (const k of Object.keys(statement.in.byMethod)) statement.in.byMethod[k] += d.byMethod?.[k] || 0;
    }
    if (d.expCash != null) {
      statement.in.depositsIn += d.depositsIn;
      statement.out.expCash += d.expCash; statement.out.expDigital += d.expDigital;
      statement.out.personalUse += d.personalUse; statement.out.bankOut += d.bankOut;
      statement.giveaways.discounts += d.discounts; statement.giveaways.internalMenu += d.internalMenu;
      statement.giveaways.internalCount += d.internalCount;
      statement.giveaways.cancelledAmount += d.cancelledAmount; statement.giveaways.cancelledCount += d.cancelledCount;
    }
    if (d.supplierPayments != null) statement.out.supplierPayments += d.supplierPayments;
    if (d.cashExpected != null) statement.cashAudit.expected += d.cashExpected;
    if (d.cashCounted != null) { statement.cashAudit.counted += d.cashCounted; statement.cashAudit.variance += d.variance || 0; }
    if (d.status === 'not_counted') statement.cashAudit.daysNotCounted += 1;
    if (d.status === 'never_opened') statement.cashAudit.daysNeverOpened += 1;
    if (d.flags.floatBreak) statement.cashAudit.floatBreaks += 1;
  }
  for (const g of ['in', 'out', 'giveaways', 'cashAudit']) {
    for (const k of Object.keys(statement[g])) {
      if (typeof statement[g][k] === 'number') statement[g][k] = round2(statement[g][k]);
    }
  }
  statement.in.byMethod = mapRound(statement.in.byMethod);

  const byDesc = (field) => (a, b) => b[field] - a[field];
  const leaks = {
    discountsByStaff: [...discountsByStaff.values()].map((d) => ({ ...d, amount: round2(d.amount) })).sort(byDesc('amount')),
    internalByStaff: [...internalByStaff.values()].map((s) => ({ ...s, menu: round2(s.menu), cost: round2(s.cost) })).sort(byDesc('menu')),
    internalByReason: [...internalByReason.values()].map((r) => ({ ...r, menu: round2(r.menu), cost: round2(r.cost) })).sort(byDesc('menu')),
    internalByDish: [...internalByDish.values()].map((d) => ({ ...d, menu: round2(d.menu) })).sort(byDesc('menu')),
    creditPOs: {
      items: creditPOsRaw.map((p) => ({ poId: String(p._id), supplierName: p.supplierId?.name || 'Supplier', amount: round2(p.totalAmount || 0), receivedAt: p.receivedAt })),
      total: round2(creditPOsRaw.reduce((s, p) => s + (p.totalAmount || 0), 0)),
    },
  };

  for (const d of days) { delete d.closedAtForCheck; delete d.openedAtForCheck; }

  return { month, timezone, statement, days, leaks };
}
