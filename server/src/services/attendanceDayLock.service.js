// server/src/services/attendanceDayLock.service.js
import StaffEmployment from '../models/StaffEmployment.js';
import DailyAttendance from '../models/DailyAttendance.js';
import Restaurant from '../models/Restaurant.js';
import { finaliseEntries } from './attendanceLock.service.js';
import { businessDateIST } from './drawerClose.service.js';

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
  for (const e of employments) {
    wageBasisByStaffId[String(e.staffId)] = e.wageBasis;
    dutyStartByStaffId[String(e.staffId)] = e.dutyStart;
  }

  const finalised = finaliseEntries(doc.entries.map((e) => e.toObject()), wageBasisByStaffId, dutyStartByStaffId);
  doc.entries.forEach((row, i) => {
    row.lateMinutes = finalised[i].lateMinutes;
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
 * Lock every restaurant's previous business day.
 *
 * Deliberately NOT gated on any plan feature. Drawer close — the other lock
 * trigger — sits behind `requirePlanFeature('shiftReports')`, which is false on
 * the base tier; if this swept only stores with the register, base-tier
 * attendance would stay editable for ever. This is the primary mechanism and
 * drawer close is merely an accelerator.
 */
export async function lockYesterdayForAllRestaurants(now = new Date()) {
  const today = new Date(businessDateIST(now));
  const yesterday = new Date(today.getTime() - 86400000);

  const restaurants = await Restaurant.find({}).select('_id').lean();
  let locked = 0;
  for (const r of restaurants) {
    try {
      const doc = await lockDay(r._id, yesterday, { lockedBy: null, lockedByName: 'system' });
      if (doc) locked += 1;
    } catch (err) {
      // One restaurant's bad data must not stop the sweep for everyone else.
      console.error(`[attendance-lock] ${r._id}:`, err.message);
    }
  }
  return { locked };
}

/**
 * Lock a day as an accelerator when the cash drawer closes — see
 * drawerClose.service.js's buildCloseReportFields, the only caller.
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
