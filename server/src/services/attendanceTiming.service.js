import { minutesBetween } from './attendanceLock.service.js';

/**
 * Arrival / exit timing against a person's duty hours, in minutes.
 *
 * `lateMinutes` keeps its existing raw meaning (`max(0, in - dutyStart)`, NO
 * grace): payroll's `lateGraceMinutes` rule reads it and applies its own
 * grace. The three new fields are the FULL minutes of the deviation once it is beyond the
 * store's grace, else 0 (grace is a threshold, not a deduction: 20 early with
 * grace 10 reads 20, 5 early reads 0), so a few minutes inside grace reads as
 * on time rather than as a deviation.
 * Any field whose input times are missing is null.
 *
 * @param {{inTime?:string|null,outTime?:string|null,dutyStart?:string|null,dutyEnd?:string|null,graceMinutes?:number}} p
 */
export function timingFor({ inTime, outTime, dutyStart, dutyEnd, graceMinutes = 10 }) {
  const grace = Number.isFinite(graceMinutes) ? graceMinutes : 10;
  let lateMinutes = null;
  let earlyArrivalMinutes = null;
  let earlyExitMinutes = null;
  let lateExitMinutes = null;
  let onTimeIn = false;
  let onTimeOut = false;

  if (inTime && dutyStart) {
    const diff = minutesBetween(dutyStart, inTime); // + late, - early
    lateMinutes = Math.max(0, diff);
    earlyArrivalMinutes = (-diff > grace ? -diff : 0);
    onTimeIn = diff <= grace;
  }
  if (outTime && dutyEnd) {
    const diff = minutesBetween(dutyEnd, outTime); // + stayed late, - left early
    earlyExitMinutes = (-diff > grace ? -diff : 0);
    lateExitMinutes = (diff > grace ? diff : 0);
    onTimeOut = diff >= -grace;
  }
  return { lateMinutes, earlyArrivalMinutes, earlyExitMinutes, lateExitMinutes, onTimeIn, onTimeOut };
}
