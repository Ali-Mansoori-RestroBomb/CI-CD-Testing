import StaffEmployment from '../models/StaffEmployment.js';
import DailyAttendance from '../models/DailyAttendance.js';
import { buildPrefillEntries, liveEmployments, createRegister, loadApprovedLeave } from './attendancePrefill.service.js';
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
export async function applyMarkToRegister({ restaurantId, staffId, date, kind, at, staffName, isFirstIn, source = 'kiosk', markerName = '', reason = '' }) {
  let doc = await DailyAttendance.findOne({ restaurantId, date });

  if (doc?.status === 'locked') {
    // The mark is already recorded (in AttendanceMark) and will surface on the
    // review screen for the manager. Only an owner can reopen a day — exactly
    // as in project A.
    //
    // A mark refused here for a locked day still counted toward `isFirstIn`
    // upstream, because that count is over AttendanceMark rows, not register
    // state (see the module doc for why). So if an owner later reopens this
    // day, the person's next tap sees a nonzero prior-accepted-ins count and
    // is refused again as `already_marked_in`, and their arrival can never
    // land in the register. This is a known gap in the reopen path, not a bug
    // in this function — isFirstIn counting marks rather than register state
    // is the brief's design, and this function must not second-guess it.
    return { applied: false, reason: 'locked' };
  }

  if (!doc) {
    // Open it via the same helpers the manager's first PATCH uses
    // (attendancePrefill.service.js), so the register a self-mark creates is
    // indistinguishable from one a manager created.
    const { live } = await liveEmployments(restaurantId);
    doc = await createRegister(restaurantId, date, live);
    if (!doc) {
      // createRegister re-finds after a duplicate-key race with another
      // opener; a null result here means that re-find found nothing (e.g. a
      // concurrent delete) — refuse cleanly rather than let entries.find
      // below throw on a null doc.
      return { applied: false, reason: 'register_unavailable' };
    }
    if (doc.status === 'locked') return { applied: false, reason: 'locked' };
  }

  let entry = doc.entries.find((e) => String(e.staffId) === String(staffId));
  if (!entry) {
    // Set up after the register opened. ADDITIVE, like A's own reconciliation —
    // a row appears, nothing is ever removed.
    const employment = await StaffEmployment.findOne({ restaurantId, staffId }).lean();
    if (!employment) return { applied: false, reason: 'not_employed' };
    doc.entries.push(...buildPrefillEntries([employment], date, await loadApprovedLeave(restaurantId, date)));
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
    by: null,                                   // no user principal recorded (kiosk device / own phone)
    // A manager marking for someone is named with their reason; the register
    // is payroll input, so who vouched for the row belongs on it.
    byName: source === 'manager'
      ? `${markerName || 'Manager'} for ${staffName || 'Staff'}: ${reason}`
      : `${staffName || 'Staff'} (${source === 'app' ? 'app' : 'kiosk'})`,
    action: 'self_mark',
  });

  await doc.save();
  return { applied: true, status: entry.status, inTime: entry.inTime, outTime: entry.outTime };
}
