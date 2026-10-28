/**
 * B4.1 (#207) — the scheduler runner: one tick of "what's due, and fire it once".
 *
 * scheduler.js decides what is due; this file does the I/O around it. Loads the
 * Chotu stores and the few facts each needs (shifts, last bill), then claims
 * every due slot in the ChotuSlotRun ledger before calling anyone. The claim is
 * an insert against a unique (store, slot, key) index, so a second process, a
 * double tick or a restart cannot fire a slot twice — a double fire would be a
 * double WhatsApp. A claim abandoned mid-slot (process died) goes stale after
 * 15 min and may be retried, as may a failed one, up to 3 attempts in total.
 *
 * Claims are batched by slot: every store due for `morning` in this tick goes to
 * the handler in one call, so a chain owner's outlets can become one message.
 * Handlers here only log; B4.2/B4.3/B9 replace them.
 */
import Restaurant from '../../models/Restaurant.js';
import ShiftReport from '../../models/ShiftReport.js';
import Order from '../../models/Order.js';
import ChotuSlotRun, { SLOT_RUN_TTL_DAYS } from '../../models/ChotuSlotRun.js';
import { businessDayKey } from '../../utils/analyticsPeriod.js';
import { businessDayOffsetMinutes } from '../../utils/operatingHours.js';
import { businessWindow } from '../../utils/businessWindow.js';
import { settledMatch } from '../../utils/orderRollup.js';
import { dueSlots, SCHEDULE } from './scheduler.js';
import { chotuTier } from './tier.js';

const TAG = '[chotu-scheduler]';
const MIN = 60000;
const DAY = 24 * 60 * MIN;
const SLOTS = ['morning', 'monday', 'night', 'sweep'];

const logOnly = (slot) => async ({ runs }) => {
  console.log(`${TAG} ${slot} ${runs.length} run(s)`);
  return {};
};
export const defaultHandlers = Object.freeze(Object.fromEntries(SLOTS.map((s) => [s, logOnly(s)])));

/** `ymd` moved by `days` calendar days. */
function shiftYmd(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Chotu stores that are not 'off'. No projection: chotuTier reads plan + settings, and flagged stores are few. */
async function loadChotuStores(now) {
  const stores = await Restaurant.find({ 'flags.chotuNotes': true }).lean();
  return stores.filter((r) => chotuTier(r, now) !== 'off');
}

/**
 * The facts dueSlots needs for the previous and current business day (the same
 * two days it judges the night on). A bill counts on the same timestamp the
 * revenue rollup uses — tokenMintedAt, else payment.paidAt (see settledMatch) —
 * so "last bill" lands on the day its token belongs to.
 */
export async function loadSignals(restaurant, now) {
  const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
  const today = businessDayKey(now, tz, businessDayOffsetMinutes(restaurant));
  const prev = shiftYmd(today, -1);
  const { start, end } = businessWindow(restaurant, prev, today);
  const todayStart = businessWindow(restaurant, today, today).start;
  const restaurantId = restaurant._id;

  const [shifts, bills] = await Promise.all([
    ShiftReport.find({ restaurantId, shiftDate: { $gte: start, $lt: end } })
      .select('shiftDate openedAt closedAt status autoClosed').lean(),
    Order.aggregate([
      { $match: settledMatch({ restaurantId }, { $gte: start, $lt: end }) },
      { $project: { at: { $ifNull: ['$tokenMintedAt', '$payment.paidAt'] } } },
      { $group: { _id: { $gte: ['$at', todayStart] }, last: { $max: '$at' } } },
    ]),
  ]);
  const lastOf = (isToday) => bills.find((b) => b._id === isToday)?.last ?? null;
  return {
    shifts: shifts.map(({ _id, ...s }) => s),
    lastBillAtByDay: { [prev]: lastOf(false), [today]: lastOf(true) },
    openNow: shifts.some((s) => s.status === 'open'),
  };
}

/** Claim one slot; returns the ledger row now owned by this tick, or null if someone else has it. */
async function claim(restaurantId, slot, key, now) {
  const days = SLOT_RUN_TTL_DAYS[slot] ?? SLOT_RUN_TTL_DAYS.default;
  try {
    const row = await ChotuSlotRun.create({
      restaurantId, slot, key, status: 'claimed', claimedAt: now, attempts: 1,
      expiresAt: new Date(now.getTime() + days * DAY),
    });
    return row.toObject();
  } catch (err) {
    if (err?.code !== 11000) throw err;
  }
  // Already there: take it over only if it failed, or its claimer died mid-slot.
  return ChotuSlotRun.findOneAndUpdate(
    {
      restaurantId, slot, key, attempts: { $lt: SCHEDULE.maxAttempts },
      $or: [
        { status: 'failed' },
        { status: 'claimed', claimedAt: { $lt: new Date(now.getTime() - SCHEDULE.staleClaimMin * MIN) } },
      ],
    },
    { $set: { status: 'claimed', claimedAt: now, finishedAt: null, error: null }, $inc: { attempts: 1 } },
    { new: true, lean: true },
  );
}

/** Close a claimed row, guarded on its attempt so a takeover after we went stale is not overwritten. */
function finish(row, status, error, now) {
  return ChotuSlotRun.updateOne(
    { _id: row._id, status: 'claimed', attempts: row.attempts },
    { $set: { status, error: error ?? null, finishedAt: now } },
  );
}

/**
 * One scheduler tick. Never throws for one store's bad data: that store is
 * logged and skipped. Returns what this tick fired and how it ended.
 */
export async function runChotuTick({
  now = new Date(),
  handlers = defaultHandlers,
  loadStores = loadChotuStores,
  loadSignals: readSignals = loadSignals,
} = {}) {
  const stores = await loadStores(now);

  const due = [];
  for (const restaurant of stores) {
    try {
      const signals = await readSignals(restaurant, now);
      for (const d of dueSlots({ restaurant, now, signals })) due.push({ restaurant, ...d });
    } catch (err) {
      console.error(`${TAG} skipped ${restaurant?._id}: ${err?.message || err}`);
    }
  }
  if (!due.length) return { fired: [] };

  // One ledger read drops what is already done, before any claim is tried.
  const ids = [...new Set(due.map((d) => String(d.restaurant._id)))];
  const done = new Set((await ChotuSlotRun.find({
    restaurantId: { $in: ids }, key: { $in: [...new Set(due.map((d) => d.key))] }, status: 'done',
  }).select('restaurantId slot key').lean()).map((r) => `${r.restaurantId}|${r.slot}|${r.key}`));

  const bySlot = new Map();
  for (const d of due) {
    if (done.has(`${d.restaurant._id}|${d.slot}|${d.key}`)) continue;
    const row = await claim(d.restaurant._id, d.slot, d.key, now);
    if (!row) continue;
    if (!bySlot.has(d.slot)) bySlot.set(d.slot, []);
    bySlot.get(d.slot).push({ ...d, row });
  }

  const fired = [];
  for (const [slot, claimed] of bySlot) {
    const runs = claimed.map(({ restaurant, key, businessDay }) => ({ restaurant, key, businessDay }));
    let failedBy = new Map();
    let thrown = null;
    try {
      const out = (await handlers[slot]({ runs, now })) || {};
      failedBy = new Map((out.failed || []).map((f) => [String(f.restaurantId), f.error]));
    } catch (err) {
      thrown = err?.message || String(err);
      console.error(`${TAG} ${slot} handler threw: ${thrown}`);
    }
    for (const c of claimed) {
      const id = String(c.restaurant._id);
      const failed = thrown != null || failedBy.has(id);
      const error = thrown ?? (failed ? String(failedBy.get(id) ?? 'failed') : null);
      await finish(c.row, failed ? 'failed' : 'done', error, now);
      fired.push({ restaurantId: c.restaurant._id, slot, key: c.key, status: failed ? 'failed' : 'done' });
    }
  }
  return { fired };
}
