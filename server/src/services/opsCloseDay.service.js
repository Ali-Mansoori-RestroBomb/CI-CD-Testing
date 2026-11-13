import Restaurant from '../models/Restaurant.js';
import OpsOutcome from '../models/OpsOutcome.js';
import OpsDayClose from '../models/OpsDayClose.js';
import { loadJudgeInputs } from './opsJudgeInputs.service.js';
import { judgeDay } from './opsJudge.service.js';
import { todayYmd } from './opsRecurrence.service.js';
import { fireRules as defaultFireRules } from './opsFire.service.js';

/** On calendar night N the latest date judged is N-2: a day needs a full day of
 *  slack for late submissions and send-backs to land before it is final. */
const LAG_DAYS = 2;
/** A store switched on (or a server down) for weeks catches up over several nights. */
const MAX_CATCH_UP = 7;

const addDays = (ymd, delta) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
};

/**
 * The dates this store still owes a judgement for, oldest first: from
 * `judgeFrom` up to today-2 (store-local), minus those already closed, capped.
 * No `judgeFrom` means "not started" - nothing is judged.
 */
export async function datesToClose(restaurant, now = new Date()) {
  const judgeFrom = restaurant.settings?.opsIncentives?.judgeFrom;
  if (!judgeFrom) return [];
  const tz = restaurant.settings?.timezone || 'Asia/Kolkata';
  const latest = addDays(todayYmd(tz, now), -LAG_DAYS);
  if (judgeFrom > latest) return [];

  const closed = new Set(
    (await OpsDayClose.find({ restaurantId: restaurant._id, ymd: { $gte: judgeFrom, $lte: latest } }, 'ymd').lean())
      .map((c) => c.ymd),
  );
  const out = [];
  for (let d = judgeFrom; d <= latest && out.length < MAX_CATCH_UP; d = addDays(d, 1)) {
    if (!closed.has(d)) out.push(d);
  }
  return out;
}

/**
 * Judge one business date and mark it closed. Safe to re-run: outcome rows are
 * unique on (restaurant, ymd, item, staff, flagNo) so a duplicate-key is the
 * expected "already written" and swallowed; the OpsDayClose upsert goes LAST,
 * so a crash before it just means the date is judged again next night.
 */
export async function closeDay(restaurantId, ymd, { fireRules = defaultFireRules } = {}) {
  const existing = await OpsDayClose.findOne({ restaurantId, ymd }).lean();
  if (existing) {
    return { outcomes: existing.counts?.outcomes || 0, cases: existing.counts?.cases || 0, skipped: true };
  }

  const inputs = await loadJudgeInputs(restaurantId, ymd);
  const rows = judgeDay({ ymd, ...inputs, restaurantId });

  if (rows.length) {
    try {
      await OpsOutcome.insertMany(rows, { ordered: false });
    } catch (err) {
      // ordered:false keeps inserting past a duplicate; only dupes are benign.
      const errs = err?.writeErrors || [];
      const dupesOnly = errs.length > 0 && errs.every((e) => (e.code ?? e.err?.code) === 11000);
      if (!dupesOnly) throw err;
    }
  }

  const outcomes = await OpsOutcome.countDocuments({ restaurantId, ymd });
  const fired = fireRules ? await fireRules(restaurantId, ymd) : null;
  const cases = fired?.created || 0;

  await OpsDayClose.updateOne(
    { restaurantId, ymd },
    { $setOnInsert: { restaurantId, ymd, closedAt: new Date() }, $set: { counts: { outcomes, cases } } },
    { upsert: true },
  );
  return { outcomes, cases };
}

/** Nightly sweep over every store with the switch on — and Ops itself on:
 *  a store whose Ops is off has no checklist to judge anyone against. One
 *  store (or date) failing is logged and never stops the others. */
export async function closeAllRestaurants(now = new Date(), opts = {}) {
  const stores = await Restaurant.find({ 'flags.opsIncentives': true, 'flags.ops': true }, '_id settings.timezone settings.opsIncentives').lean();
  let closed = 0;
  for (const store of stores) {
    try {
      for (const ymd of await datesToClose(store, now)) {
        await closeDay(store._id, ymd, opts);
        closed += 1;
      }
    } catch (err) {
      console.error(`[ops-close-day] ${store._id} failed:`, err.message);
    }
  }
  return { stores: stores.length, closed };
}
