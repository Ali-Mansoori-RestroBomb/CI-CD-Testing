// server/src/services/attendanceDayLock.service.js
import StaffEmployment from '../models/StaffEmployment.js';
import DailyAttendance from '../models/DailyAttendance.js';
import { finaliseEntries } from './attendanceLock.service.js';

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
