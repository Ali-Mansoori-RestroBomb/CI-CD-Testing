/**
 * Who is working: the roster minus anyone marked off that day. Shared by the
 * day-close judge (who can be blamed) and the reminder cron (who gets pinged),
 * so the two never disagree about whether someone was on duty.
 *
 *   roster      [{ staffId, name, role }]
 *   attendance  Map<staffIdString, 'present'|'weekly_off'|'leave'|'absent'>
 */
const EXCUSED = new Set(['weekly_off', 'leave', 'absent']);

export const isExcused = (attendance, staffId) => EXCUSED.has(attendance?.get(String(staffId)));

export function onDuty(roster = [], attendanceByStaffId = new Map()) {
  return roster.filter((p) => !isExcused(attendanceByStaffId, p.staffId));
}
