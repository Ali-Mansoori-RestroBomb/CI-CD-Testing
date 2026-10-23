import OpsRun from '../models/OpsRun.js';
import OpsTask from '../models/OpsTask.js';
import Staff from '../models/Staff.js';
import StaffEmployment from '../models/StaffEmployment.js';
import DailyAttendance from '../models/DailyAttendance.js';
import { materialiseAll } from './opsRun.service.js';
import { materialiseTasks } from './opsTask.service.js';
import { normaliseRunEntries, normaliseTasks } from './opsCompliance.service.js';
import { dueInstantMs, todayYmd } from './opsRecurrence.service.js';
import { isEmployedOn } from './attendancePrefill.service.js';

/** DailyAttendance spells it 'week_off'; judgeDay's vocabulary is 'weekly_off'.
 *  A half day is a day worked, so it excuses nobody. */
const ATTENDANCE_MAP = { week_off: 'weekly_off', leave: 'leave', absent: 'absent', present: 'present', half_day: 'present' };

const dayMarker = (ymd) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};

/**
 * Who is on the books for `ymd` and how each of them was marked that day. The
 * roster is employed-on-ymd and active; attendance is judgeDay's vocabulary.
 * Shared by the day-close judge and the live reminder cron.
 */
export async function loadRosterAndAttendance(restaurantId, ymd) {
  const dayStart = dueInstantMs(ymd, '00:00');
  const [staff, employments, att] = await Promise.all([
    Staff.find({ restaurantId }).select('name role isActive deactivatedAt').lean(),
    StaffEmployment.find({ restaurantId }).lean(),
    DailyAttendance.findOne({ restaurantId, date: dayMarker(ymd) }).lean(),
  ]);
  const empByStaff = new Map(employments.map((e) => [String(e.staffId), e]));
  const marker = dayMarker(ymd);
  const roster = staff
    .filter((s) => {
      if (s.isActive === false && !s.deactivatedAt) return false;
      if (s.deactivatedAt && s.deactivatedAt.getTime() < dayStart) return false;
      const emp = empByStaff.get(String(s._id));
      return !emp || isEmployedOn(emp, marker);
    })
    .map((s) => ({ staffId: String(s._id), name: s.name || '', role: s.role }));

  const attendance = new Map();
  for (const e of att?.entries || []) {
    attendance.set(String(e.staffId), ATTENDANCE_MAP[e.status] || e.status);
  }
  return { roster, attendance };
}

/**
 * Everything judgeDay needs for one business date, loaded from the DB.
 *
 * Materialises the day's runs and recurring tasks first, so a day nobody
 * opened still has its items (both are idempotent upserts). Items are the
 * day's checklist entries and tasks due that day, PLUS tasks flagged on that
 * day though due earlier - judgeDay emits only their sent_back rows.
 */
export async function loadJudgeInputs(restaurantId, ymd) {
  await materialiseAll(restaurantId, ymd);
  await materialiseTasks(restaurantId, ymd);

  const dayStart = dueInstantMs(ymd, '00:00');
  const dayEnd = dueInstantMs(ymd, '');
  const today = todayYmd();

  const [runs, tasks, { roster, attendance }] = await Promise.all([
    OpsRun.find({ restaurantId, date: ymd }).lean(),
    OpsTask.find({
      restaurantId,
      $or: [
        { dueYmd: ymd },
        { history: { $elemMatch: { action: 'flagged', at: { $gte: new Date(dayStart), $lte: new Date(dayEnd) } } } },
      ],
    }).lean(),
    loadRosterAndAttendance(restaurantId, ymd),
  ]);

  const items = [...normaliseRunEntries(runs, today), ...normaliseTasks(tasks, today)];
  return { items, roster, attendance };
}
