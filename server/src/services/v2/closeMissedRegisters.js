/**
 * End of day for the Daily register — spec 2026-09-29-daily-register-autoclose-and-ux-design.md.
 *
 * A v2 register sits in `draft` until someone closes it. When nobody does, this
 * hourly sweep closes it at the outlet's close time (03:00, or businessDayStart
 * + 1h when later — autoCloseMinutes):
 *
 *   - If anything was counted, it closes the day through the SAME routine a
 *     person uses (closeRegister), applying ONLY the counted rows. Uncounted
 *     rows keep their stock and stay due tomorrow; an amber/red count nobody
 *     explained is recorded as `not_explained`. Nothing is guessed — every
 *     number applied is one a person typed.
 *   - If nothing was counted, it is marked `missed` and writes no stock, as
 *     before: there is nothing to apply.
 *
 * Either way the register leaves `draft`, which is what stops a stale draft
 * being submitted days later against an old `opening` snapshot — submit and
 * this sweep both claim on `status: 'draft'`, so they can never both apply.
 */

import DailyStock from '../../models/v2/DailyStock.js';
import Restaurant from '../../models/Restaurant.js';
import { ymdInTZ } from './countDue.js';
import { autoCloseMinutes } from './registerBody.js';
import { closeRegister } from './closeRegister.js';

/**
 * Local hour, 0-23, in the outlet's own zone. `hourCycle: 'h23'` rather than
 * `hour12: false`, which renders midnight as "24" in some ICU versions.
 */
export function hourInTZ(date, timeZone) {
  return Number(
    new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(date),
  );
}

/** The calendar day before `ymd`, as YYYY-MM-DD. */
export function previousYmd(ymd) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  t.setUTCDate(t.getUTCDate() - 1);
  return t.toISOString().slice(0, 10);
}

/** Minutes after local midnight, in the outlet's own zone. */
export function minutesInTZ(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const get = (t) => Number(parts.find((p) => p.type === t)?.value || 0);
  return get('hour') * 60 + get('minute');
}

export function isDue(dateYmd, now, timeZone, closeMinutes) {
  const today = ymdInTZ(now, timeZone);
  if (dateYmd >= today) return false;                        // today's, or dated ahead
  if (dateYmd < previousYmd(today)) return true;             // older than yesterday
  return minutesInTZ(now, timeZone) >= closeMinutes;         // yesterday's: wait for the close time
}

const hasCount = (doc) => (doc.entries || []).some((e) => e.counted !== null && e.counted !== undefined);

/**
 * End-of-day verdict for ONE draft — shared by the hourly sweep below and by
 * getRegister, which closes an outlet's older drafts before opening today's
 * (I1, final review). Re-reads the draft right before deciding, so a count
 * saved after the caller's own read is the one applied (I3b).
 *
 *   - counted rows → closeRegister(auto)   → 'autoClosed'
 *   - nothing counted → conditional missed → 'missed'
 *   - no longer draft / lost a claim       → 'skipped'
 *   - reopened by an owner                 → 'reopened' (left draft)
 *
 * Callers decide WHETHER a draft is due; this decides only what closing it means.
 * Throws on failure; callers log and carry on.
 */
export async function closeDraft(draft, { now = new Date() } = {}) {
  const fresh = await DailyStock.findOne({ _id: draft._id, restaurantId: draft.restaurantId, status: 'draft' });
  if (!fresh) return 'skipped';
  // A draft with a reversed submission is one an owner reopened to correct.
  // Closing it again automatically would undo that reopen behind their back
  // (I2, final review); it stays a draft until a person closes it.
  if ((fresh.submissions || []).some((s) => s.reversedAt)) return 'reopened';
  const dateYmd = new Date(fresh.date).toISOString().slice(0, 10);

  if (hasCount(fresh)) {
    const r = await closeRegister(fresh, { dateParam: dateYmd, auto: true, now });
    return r.claimed ? 'autoClosed' : 'skipped';
  }
  // Conditional on `draft` so an operator submitting at this exact moment
  // wins — their count is real, this verdict is a default.
  const marked = await DailyStock.findOneAndUpdate(
    { _id: fresh._id, restaurantId: fresh.restaurantId, status: 'draft' },
    { $set: { status: 'missed', missedAt: now } },
    { new: true },
  );
  return marked ? 'missed' : 'skipped';
}

export async function closeMissedRegisters({ now = new Date() } = {}) {
  const drafts = await DailyStock.find({ status: 'draft' });
  if (drafts.length === 0) return { checked: 0, closed: 0, autoClosed: 0, missed: 0, failed: 0 };

  const ids = [...new Set(drafts.map((d) => String(d.restaurantId)))];
  const restaurants = await Restaurant.find({ _id: { $in: ids } })
    .select('settings.timezone settings.businessDayStart isSuspended')
    .lean();
  const byId = new Map(restaurants.map((r) => [String(r._id), r]));

  let autoClosed = 0;
  let missed = 0;
  let failed = 0;
  for (const draft of drafts) {
    const outlet = byId.get(String(draft.restaurantId));
    if (outlet?.isSuspended) continue;
    const timeZone = outlet?.settings?.timezone || 'Asia/Kolkata';
    const dateYmd = new Date(draft.date).toISOString().slice(0, 10);

    // isDue is inside the try: an outlet with a bad stored timezone makes Intl
    // throw, and that must cost this one draft, not the whole sweep (I3a).
    try {
      if (!isDue(dateYmd, now, timeZone, autoCloseMinutes(outlet?.settings?.businessDayStart))) continue;
      const verdict = await closeDraft(draft, { now });
      if (verdict === 'autoClosed') autoClosed += 1;
      else if (verdict === 'missed') missed += 1;
    } catch (err) {
      failed += 1;
      console.error(`[register] auto-close failed for ${draft.restaurantId} ${dateYmd}:`, err.message);
    }
  }
  return { checked: drafts.length, closed: autoClosed + missed, autoClosed, missed, failed };
}
