
/**
 * The register arrives filled in, not blank. A manager corrects the two or
 * three people who were different today rather than typing twenty names —
 * which is the whole reason it gets done at all.
 *
 * Pure by design: no database, no clock. Everything it needs is an argument,
 * so the weekly-off and employment-boundary rules are unit-testable.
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
export function buildPrefillEntries(employments, date) {
  const dow = dayOfWeek(date);
  return employments
    .filter((e) => isEmployedOn(e, date))
    .map((e) => {
      const off = Array.isArray(e.weeklyOff) && e.weeklyOff.includes(dow);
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
