import Staff from '../models/Staff.js';
import StaffEmployment from '../models/StaffEmployment.js';
import DailyAttendance from '../models/DailyAttendance.js';
import { buildPrefillEntries } from './attendancePrefill.service.js';
import { istHhmm } from './selfMarkFence.service.js';

/**
 * Put an ACCEPTED mark into the day's register.
 *
 * A self-mark is an INPUT to the register, never the last word on it: the
 * manager's patchDay still overrides, and A's invariants are untouched —
 * prefill stays additive, lateMinutes stays frozen at lock, and a locked day
 * stays locked.
 *
 * Caller must only pass marks with `accepted: true`. A refused attempt is
 * recorded in AttendanceMark and stops there; letting it near the register
 * would fabricate payroll input from an attempt we rejected.
 */
export async function applyMarkToRegister({ restaurantId, staffId, date, kind, at, staffName, isFirstIn }) {
  let doc = await DailyAttendance.findOne({ restaurantId, date });

  if (doc?.status === 'locked') {
    // The mark is already recorded and will surface on the review screen for
    // the manager. Only an owner can reopen a day — exactly as in project A.
    return { applied: false, reason: 'locked' };
  }

  if (!doc) {
    // Open it the same way the manager's first PATCH does, so the register a
    // self-mark creates is indistinguishable from one a manager created.
    const employments = await StaffEmployment.find({ restaurantId }).lean();
    const activeStaff = await Staff.find({ restaurantId, isActive: true }).select('_id').lean();
    const activeIds = new Set(activeStaff.map((s) => String(s._id)));
    const live = employments.filter((e) => activeIds.has(String(e.staffId)));
    try {
      doc = await DailyAttendance.create({
        restaurantId, date, entries: buildPrefillEntries(live, date),
      });
    } catch (err) {
      if (err.code !== 11000) throw err;           // raced with another opener
      doc = await DailyAttendance.findOne({ restaurantId, date });
      if (doc?.status === 'locked') return { applied: false, reason: 'locked' };
    }
  }

  let entry = doc.entries.find((e) => String(e.staffId) === String(staffId));
  if (!entry) {
    // Set up after the register opened. ADDITIVE, like A's own reconciliation —
    // a row appears, nothing is ever removed.
    const employment = await StaffEmployment.findOne({ restaurantId, staffId }).lean();
    if (!employment) return { applied: false, reason: 'not_employed' };
    doc.entries.push(...buildPrefillEntries([employment], date));
    entry = doc.entries.find((e) => String(e.staffId) === String(staffId));
    if (!entry) return { applied: false, reason: 'not_employed' };
  }

  const hhmm = istHhmm(at);

  if (kind === 'in') {
    // The FIRST arrival is the arrival. A second in-mark is recorded as a mark
    // but must not move the register — otherwise stepping out for supplies and
    // marking again on return would rewrite the morning.
    if (!isFirstIn) return { applied: false, reason: 'already_marked_in' };

    entry.status = 'present';
    entry.inTime = hhmm;
    // A person who self-marks is present, so any leave classification a prefill
    // or an earlier edit left behind no longer describes the day.
    entry.leaveType = null;
    entry.leavePaid = null;
  } else {
    // The LAST departure is the departure — a later out-mark overwrites.
    entry.outTime = hhmm;
  }

  doc.editHistory.push({
    at: new Date(),
    by: null,                                   // no user; the kiosk is a device
    byName: `${staffName || 'Staff'} (kiosk)`,
    action: 'self_mark',
  });

  await doc.save();
  return { applied: true, status: entry.status, inTime: entry.inTime, outTime: entry.outTime };
}
