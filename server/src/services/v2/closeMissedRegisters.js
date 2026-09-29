import DailyStock from '../../models/v2/DailyStock.js';
import Restaurant from '../../models/Restaurant.js';
import { ymdInTZ } from './countDue.js';

/**
 * Close the registers nobody counted — WITHOUT counting them.
 *
 * A v2 register is created for the outlet's current business day and then sits
 * in `draft` until someone submits it. Nothing ever closed a draft that was
 * simply skipped, which left two problems.
 *
 * The first is a missing record: a skipped day had no closing entry at all, so
 * "we didn't count on the 14th" and "the 14th never existed" looked identical
 * in the data. A run of missed days is exactly the management signal this
 * register exists to produce, and it was invisible.
 *
 * The second is worse. `submitRegister` is deliberately NOT guarded to the
 * current business day — a count that starts at 23:50 has to be submittable at
 * 00:05, and locking that out mid-count would be its own failure. But with
 * nothing else bounding it, a draft left open on the 14th could still be
 * submitted on the 17th, applying a variance computed against a three-day-old
 * `opening` snapshot onto today's stock. That is the shape of the legacy reopen
 * bug this rebuild exists to kill.
 *
 * Marking the draft `missed` solves both, and solves the second one without a
 * second rule: submit already claims on `status: 'draft'`, so a missed register
 * stops being submittable as a consequence of being closed, not because a date
 * check was bolted onto the submit path.
 *
 * This writes NO stock. That is the whole point — an auto-submit would apply
 * variance adjustments nobody verified, and on a half-counted register it would
 * compute them from counts that were never finished. Whatever was typed stays
 * on the document as a partial record of the day.
 */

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

/**
 * Grace hour. A register for the 14th is not missed the instant the 15th
 * begins — a late shift closing at 01:00 is still counting the 14th, and
 * closing it out from under them would lose the count they are typing. It
 * becomes missed at 06:00 on the 15th, by which time no shift is still open.
 */
export const GRACE_HOUR = 6;

export function isMissed(dateYmd, now, timeZone, graceHour = GRACE_HOUR) {
  const today = ymdInTZ(now, timeZone);
  if (dateYmd >= today) return false;                    // today's, or dated ahead
  if (dateYmd < previousYmd(today)) return true;         // older than yesterday: no grace left
  return hourInTZ(now, timeZone) >= graceHour;           // yesterday's: wait for the grace hour
}

export async function closeMissedRegisters({ now = new Date() } = {}) {
  // Only drafts can be missed; a submitted register is already closed.
  const drafts = await DailyStock.find({ status: 'draft' })
    .select('_id restaurantId date')
    .lean();
  if (drafts.length === 0) return { checked: 0, closed: 0 };

  const ids = [...new Set(drafts.map((d) => String(d.restaurantId)))];
  const restaurants = await Restaurant.find({ _id: { $in: ids } })
    .select('settings.timezone')
    .lean();
  const tzById = new Map(restaurants.map((r) => [String(r._id), r?.settings?.timezone || 'Asia/Kolkata']));

  let closed = 0;
  for (const draft of drafts) {
    const timeZone = tzById.get(String(draft.restaurantId)) || 'Asia/Kolkata';
    const dateYmd = new Date(draft.date).toISOString().slice(0, 10);
    if (!isMissed(dateYmd, now, timeZone)) continue;

    // Conditional on `draft` so an operator submitting at this exact moment
    // wins — their count is real, this sweep's verdict is only a default.
    const marked = await DailyStock.findOneAndUpdate(
      { _id: draft._id, status: 'draft' },
      { $set: { status: 'missed', missedAt: now } },
      { new: true },
    );
    if (marked) closed += 1;
  }
  return { checked: drafts.length, closed };
}
