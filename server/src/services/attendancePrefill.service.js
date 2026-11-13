import Staff from '../models/Staff.js';
import StaffEmployment from '../models/StaffEmployment.js';
import DailyAttendance from '../models/DailyAttendance.js';
import LeaveRequest from '../models/LeaveRequest.js';

/**
 * The register arrives filled in, not blank. A manager corrects the two or
 * three people who were different today rather than typing twenty names —
 * which is the whole reason it gets done at all.
 *
 * `isEmployedOn` and `buildPrefillEntries` are pure by design: no database, no
 * clock, everything they need is an argument, so the weekly-off and
 * employment-boundary rules are unit-testable. `liveEmployments` and
 * `createRegister` below are their DB-touching companions — moved here (from
 * attendance.controller.js) so the manager's own register-open path and the
 * self-mark write-through (selfMarkRegister.service.js) share one definition
 * of "who's live" and "how a register gets opened", rather than each keeping
 * its own copy that could silently drift from the other.
 */

/** Day-of-week in UTC. `date` is always the UTC-midnight marker for an IST
 *  business date, so UTC getters read the intended calendar day. */
const dayOfWeek = (date) => new Date(date).getUTCDay();

const atMidnightUTC = (d) => {
  const x = new Date(d);
  return Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate());
};

/**
 * Was this person on the payroll on this date?
 *
 * Both boundaries are INCLUSIVE. Someone who joined today worked today, and
 * someone whose last day was today also worked it — excluding either would
 * silently drop a day the person is owed for.
 */
export function isEmployedOn(employment, date) {
  const day = atMidnightUTC(date);
  if (employment.joinedOn && atMidnightUTC(employment.joinedOn) > day) return false;
  if (employment.exitedOn && atMidnightUTC(employment.exitedOn) < day) return false;
  return true;
}

/**
 * One entry per employed person, defaulted to the normal case.
 *
 * @param {Array<object>} employments plain StaffEmployment objects
 * @param {Date} date UTC-midnight marker for the IST business date
 * @returns {Array<object>} entries ready to embed in a DailyAttendance
 */
export function buildPrefillEntries(employments, date, approvedLeave = []) {
  const dow = dayOfWeek(date);
  const ymd = new Date(date).toISOString().slice(0, 10);
  return employments
    .filter((e) => isEmployedOn(e, date))
    .map((e) => {
      const off = Array.isArray(e.weeklyOff) && e.weeklyOff.includes(dow);
      // Approved leave covers working days only: a weekly off is not a day to
      // spend leave on, and turning it into leave would change pay.
      const leave = off ? null : approvedLeave.find((l) => String(l.staffId) === String(e.staffId) && l.fromYmd <= ymd && ymd <= l.toYmd);
      if (leave) {
        return {
          staffId: e.staffId, status: 'leave', leaveType: leave.leaveType, leavePaid: leave.leavePaid ?? null,
          inTime: null, outTime: null, shiftCount: null, lateMinutes: null, incomplete: false, note: '',
        };
      }
      return {
        staffId: e.staffId,
        status: off ? 'week_off' : 'present',
        leaveType: null,
        leavePaid: null,
        inTime: off ? null : e.dutyStart,
        outTime: null,
        shiftCount: null,
        lateMinutes: null,
        incomplete: false,
        note: '',
      };
    });
}

/** Approved leave requests covering `date`, for prefilling a register. */
export async function loadApprovedLeave(restaurantId, date) {
  const ymd = new Date(date).toISOString().slice(0, 10);
  return LeaveRequest.find({ restaurantId, status: 'approved', fromYmd: { $lte: ymd }, toYmd: { $gte: ymd } })
    .select('staffId fromYmd toYmd leaveType leavePaid').lean();
}

/** Employments for staff currently active, plus the raw sets a caller needs
 *  to compute `needsSetup` alongside them. */
export async function liveEmployments(restaurantId) {
  const employments = await StaffEmployment.find({ restaurantId }).lean();
  const activeStaff = await Staff.find({ restaurantId, isActive: true }).select('name').lean();
  const activeIds = new Set(activeStaff.map((s) => String(s._id)));
  const live = employments.filter((e) => activeIds.has(String(e.staffId)));
  return { employments, activeStaff, live };
}

/**
 * Create the register for `date`, prefilled. Two requests racing to open the
 * same day is settled by the unique index, not by this function.
 */
export async function createRegister(restaurantId, date, live) {
  const entries = buildPrefillEntries(live, date, await loadApprovedLeave(restaurantId, date));
  try {
    return await DailyAttendance.create({ restaurantId, date, entries });
  } catch (err) {
    if (err.code !== 11000) throw err;
    return DailyAttendance.findOne({ restaurantId, date });
  }
}
