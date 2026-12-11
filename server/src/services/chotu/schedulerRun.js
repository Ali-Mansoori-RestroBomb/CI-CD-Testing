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
 * Each slot's handler is B4.3's deliverSlot (makeHandlers).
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
import { deliverSlot } from './deliver.js';

const TAG = '[chotu-scheduler]';
const MIN = 60000;
const DAY = 24 * 60 * MIN;
const SLOTS = ['morning', 'monday', 'night', 'sweep'];

/** Every slot runs through B4.3's deliverSlot; `deps` swaps its gateway, composer, clock and log (tests). */
export function makeHandlers(deps) {
  return Object.freeze(Object.fromEntries(SLOTS.map((slot) => [slot, async ({ runs, now }) => {
    const { failed } = await deliverSlot({ slot, runs, now }, deps);
    return { failed };
  }])));
}
export const defaultHandlers = makeHandlers();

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
 * two days it judges the night on). A bill's DAY follows the revenue rollup —
 * tokenMintedAt, else payment.paidAt (see settledMatch) — so a table carried past
 * midnight stays on the day its token belongs to. Its TIME is when it was paid
 * (falling back to the token), since "last bill + 60 min quiet" means the last
 * money taken, not the last table opened.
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
      // createdAt bound lets the { restaurantId, createdAt } index cut the legacy
      // paidAt fallback (no paidAt index); a bill is never created a day before its window.
      { $match: settledMatch({ restaurantId, createdAt: { $gte: new Date(start.getTime() - DAY) } },
        { $gte: start, $lt: end }) },
      { $project: {
        day: { $ifNull: ['$tokenMintedAt', '$payment.paidAt'] },
        at: { $ifNull: ['$payment.paidAt', '$tokenMintedAt'] },
      } },
      { $group: { _id: { $gte: ['$day', todayStart] }, last: { $max: '$at' } } },
    ]),
  ]);
  const lastOf = (isToday) => bills.find((b) => b._id === isToday)?.last ?? null;
  return {
    shifts: shifts.map(({ _id, ...s }) => s),
    lastBillAtByDay: { [prev]: lastOf(false), [today]: lastOf(true) },
    openNow: shifts.some((s) => s.status === 'open'),
  };
}

/**
 * Claim one slot; returns the ledger row now owned by this tick, or null if someone else has it.
 *
 * Stale takeover is by age alone: a handler still running after
 * SCHEDULE.staleClaimMin can be claimed again by the next tick, so handlers
 * (B4.2+) must finish well under 15 min. What makes such a retry safe is
 * downstream idempotency — ChotuNote's unique dedupe, and B4.3 checking
 * delivered.whatsapp before it sends — not this ledger.
 */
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
 *
 * Handler contract: `handlers[slot]({ runs, now })` gets every run claimed for
 * that slot this tick (`{ restaurant, key, businessDay }`) and may resolve to
 * `{ failed: [{ restaurantId, key?, error }] }`. With `key`, only that run fails
 * (one store can have two nights in a batch); without it, every run of that
 * store in the batch fails. Throwing fails the whole batch. Anything not listed
 * is marked done.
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
    let row;
    try {
      row = await claim(d.restaurant._id, d.slot, d.key, now);
    } catch (err) {
      console.error(`${TAG} claim ${d.slot} ${d.restaurant._id} ${d.key} failed: ${err?.message || err}`);
      continue;
    }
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
      failedBy = new Map((out.failed || []).map((f) =>
        [f.key != null ? `${f.restaurantId}|${f.key}` : String(f.restaurantId), f.error]));
    } catch (err) {
      thrown = err?.message || String(err);
      console.error(`${TAG} ${slot} handler threw: ${thrown}`);
    }
    for (const c of claimed) {
      const id = String(c.restaurant._id);
      const hit = [`${id}|${c.key}`, id].find((k) => failedBy.has(k));
      const failed = thrown != null || hit != null;
      const error = thrown ?? (failed ? String(failedBy.get(hit) ?? 'failed') : null);
      try {
        await finish(c.row, failed ? 'failed' : 'done', error, now);
      } catch (err) {
        // The row stays 'claimed' and goes stale, so the slot is retried later.
        console.error(`${TAG} finish ${slot} ${id} ${c.key} failed: ${err?.message || err}`);
      }
      fired.push({ restaurantId: c.restaurant._id, slot, key: c.key, status: failed ? 'failed' : 'done' });
    }
  }
  return { fired };
}
