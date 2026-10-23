// server/src/services/attendanceDayLock.service.js
import StaffEmployment from '../models/StaffEmployment.js';
import DailyAttendance from '../models/DailyAttendance.js';
import Restaurant from '../models/Restaurant.js';
import { finaliseEntries } from './attendanceLock.service.js';
import { businessDateIST } from './drawerClose.service.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';

/**
 * Commit one day. Idempotent: a day already locked is left exactly as it is,
 * which is what makes the frozen `lateMinutes` actually frozen.
 *
 * @returns {Promise<object|null>} the locked doc, or null if there was nothing to do
 */
export async function lockDay(restaurantId, date, { lockedBy = null, lockedByName = '' } = {}) {
  const doc = await DailyAttendance.findOne({ restaurantId, date, status: 'draft' });
  if (!doc) return null;

  const employments = await StaffEmployment.find({ restaurantId }).lean();
  const wageBasisByStaffId = {};
  const dutyStartByStaffId = {};
  const dutyEndByStaffId = {};
  for (const e of employments) {
    wageBasisByStaffId[String(e.staffId)] = e.wageBasis;
    dutyStartByStaffId[String(e.staffId)] = e.dutyStart;
    dutyEndByStaffId[String(e.staffId)] = e.dutyEnd;
  }

  const store = await Restaurant.findById(restaurantId).select('settings.hrSelfMarking.graceMinutes').lean();
  const graceMinutes = store?.settings?.hrSelfMarking?.graceMinutes ?? 10;

  const finalised = finaliseEntries(
    doc.entries.map((e) => e.toObject()),
    wageBasisByStaffId, dutyStartByStaffId, dutyEndByStaffId, graceMinutes,
  );
  doc.entries.forEach((row, i) => {
    row.lateMinutes = finalised[i].lateMinutes;
    row.earlyArrivalMinutes = finalised[i].earlyArrivalMinutes;
    row.earlyExitMinutes = finalised[i].earlyExitMinutes;
    row.lateExitMinutes = finalised[i].lateExitMinutes;
    row.incomplete = finalised[i].incomplete;
  });

  doc.status = 'locked';
  doc.lockedAt = new Date();
  doc.lockedBy = lockedBy;
  doc.editHistory.push({ at: new Date(), by: lockedBy, byName: lockedByName, action: 'lock' });
  await doc.save();
  return doc;
}

/**
 * Lock every restaurant's stale drafts — every draft dated before today's
 * business date, not just yesterday's. A manager who backfills last Sunday's
 * register on Monday (or later still) must have that day lock at the next
 * boundary sweep same as any other; leaving only "yesterday" bound left every
 * older draft editable forever.
 *
 * Deliberately NOT gated on any plan feature. Drawer close — the other lock
 * trigger — sits behind `requirePlanFeature('shiftReports')`, which is false on
 * the base tier; if this swept only stores with the register, base-tier
 * attendance would stay editable for ever. This is the primary mechanism and
 * drawer close is merely an accelerator.
 *
 * Excludes suspended restaurants, matching `startDigestCron` (cron.service.js).
 *
 * Idempotent: `lockDay` only ever matches `status: 'draft'`, so a day already
 * locked by an earlier sweep (or by drawer close) is simply skipped.
 */
export async function lockYesterdayForAllRestaurants(now = new Date()) {
  const restaurants = await Restaurant.find({ isSuspended: { $ne: true } })
    .select('_id settings.businessDayStart')
    .lean();
  let locked = 0;
  for (const r of restaurants) {
    try {
      // "Today" is per store, not global. A store whose business day starts at
      // 05:00 is still serving at 00:20 IST when this runs; at offset 0 its
      // current day would read as stale and get locked mid-shift — freezing
      // lateness and refusing further edits on a day still in service. The
      // drawer-close hook already passes each store's real offset; this agrees
      // with it rather than contradicting it.
      const today = new Date(businessDateIST(now, businessDayOffsetMinutes(r)));
      const staleDrafts = await DailyAttendance.find({
        restaurantId: r._id,
        status: 'draft',
        date: { $lt: today },
      }).select('date').lean();
      for (const draft of staleDrafts) {
        const doc = await lockDay(r._id, draft.date, { lockedBy: null, lockedByName: 'system' });
        if (doc) locked += 1;
      }
    } catch (err) {
      // One restaurant's bad data must not stop the sweep for everyone else.
      console.error(`[attendance-lock] ${r._id}:`, err.message);
    }
  }
  return { locked };
}

/**
 * Lock a day as an accelerator when the cash drawer closes — see
 * shift.controller.js's closeShift, the only caller (fires AFTER the
 * ShiftReport save, beside markAutoSatisfied, with the closer's identity).
 *
 * Swallows everything, including a missing/invalid restaurantId or date.
 * Closing a cash drawer is the operator's end-of-night ritual, reconciling
 * real money — it must never fail because attendance had a problem.
 * `lockYesterdayForAllRestaurants` (the nightly boundary sweep) is the
 * primary mechanism and will catch the day regardless; this is merely an
 * accelerator so the day locks the moment the drawer does, instead of
 * waiting for the sweep.
 */
export async function lockDayForDrawerClose(restaurantId, date, { lockedBy = null, lockedByName = '' } = {}) {
  try {
    if (!restaurantId || !date) return null;
    return await lockDay(restaurantId, date, { lockedBy, lockedByName });
  } catch (err) {
    console.error('[attendance-lock] drawer-close hook:', err.message);
    return null;
  }
}
