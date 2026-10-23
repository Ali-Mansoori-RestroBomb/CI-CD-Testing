import mongoose from 'mongoose';
import Staff from '../models/Staff.js';
import StaffEmployment from '../models/StaffEmployment.js';
import DailyAttendance from '../models/DailyAttendance.js';
import AttendanceMark from '../models/AttendanceMark.js';
import LeaveRequest from '../models/LeaveRequest.js';
import StaffAdjustment from '../models/StaffAdjustment.js';
import OpsOutcome from '../models/OpsOutcome.js';
import PayRun from '../models/PayRun.js';
import { timingFor } from './attendanceTiming.service.js';
import { buildPrefillEntries, isEmployedOn, liveEmployments } from './attendancePrefill.service.js';
import { computeBalances } from './adjustmentBalance.service.js';
import OpsProcess from '../models/OpsProcess.js';
import OpsTask from '../models/OpsTask.js';
import { materialiseAll } from './opsRun.service.js';
import { materialiseTasks } from './opsTask.service.js';
import { todayYmd as opsTodayYmd } from './opsRecurrence.service.js';
import { visibleTo } from '../controllers/opsTask.controller.js';
import { entryPhotos } from '../controllers/opsRun.controller.js';

/**
 * Read side of the staff app. Everything here READS: no function opens a
 * register (`createRegister`) or writes a mark — CLAUDE.md, "Reads must not
 * write". Days without a register doc are answered from `buildPrefillEntries`
 * and left unsaved.
 */

const DEFAULT_GRACE_MINUTES = 10;

const dateOf = (ymd) => new Date(`${ymd}T00:00:00.000Z`);
const oid = (v) => new mongoose.Types.ObjectId(String(v));

/** Approved leave covering `ymd` for one person (R2: read directly, not via prefill). */
const leaveCovering = (leaves, ymd) => leaves.find((l) => l.fromYmd <= ymd && ymd <= l.toYmd) || null;

const graceOf = (restaurant) => restaurant?.settings?.hrSelfMarking?.graceMinutes ?? DEFAULT_GRACE_MINUTES;

/** in allowed iff no accepted 'in' today; out iff an accepted 'in' with no accepted 'out' after it. */
export function canMarkFrom({ employed, onLeave, marks }) {
  if (!employed) return { in: false, out: false, reason: 'Not set up in HR yet' };
  if (onLeave) return { in: false, out: false, reason: 'You are on leave today' };
  const accepted = marks.filter((m) => m.accepted).sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  const lastIn = accepted.map((m) => m.kind).lastIndexOf('in');
  if (lastIn === -1) return { in: true, out: false };
  const outAfter = accepted.slice(lastIn + 1).some((m) => m.kind === 'out');
  if (!outAfter) return { in: false, out: true };
  return { in: false, out: false, reason: 'You have already marked in and out today' };
}

export async function myToday({ restaurantId, staffId, restaurant, ymd }) {
  const date = dateOf(ymd);
  const sid = oid(staffId);
  const [employment, day, leaves, marks] = await Promise.all([
    StaffEmployment.findOne({ restaurantId, staffId: sid }).lean(),
    DailyAttendance.findOne({ restaurantId, date }).select('entries').lean(),
    LeaveRequest.find({ restaurantId, staffId: sid, status: 'approved', fromYmd: { $lte: ymd }, toYmd: { $gte: ymd } }).lean(),
    AttendanceMark.find({ restaurantId, staffId: sid, date }).select('kind accepted createdAt').lean(),
  ]);
  const employed = !!employment && isEmployedOn(employment, date);
  const onLeave = employed && !!leaveCovering(leaves, ymd);
  const entry = day?.entries?.find((e) => String(e.staffId) === String(sid))
    || (employed ? buildPrefillEntries([employment], date)[0] : null);
  const acceptedKinds = new Set(marks.filter((m) => m.accepted).map((m) => m.kind));
  // A prefilled in-time is the duty start, not an arrival: only show times a mark (or the register) really recorded.
  const hasRegisterDoc = !!day?.entries?.some((e) => String(e.staffId) === String(sid));
  const inTime = acceptedKinds.has('in') || hasRegisterDoc ? entry?.inTime ?? null : null;
  const outTime = acceptedKinds.has('out') || hasRegisterDoc ? entry?.outTime ?? null : null;
  return {
    ymd,
    duty: employed && employment.dutyStart ? { start: employment.dutyStart, end: employment.dutyEnd ?? null } : null,
    status: onLeave ? 'leave' : (entry?.status ?? null),
    inTime,
    outTime,
    timing: timingFor({
      inTime, outTime, dutyStart: employment?.dutyStart, dutyEnd: employment?.dutyEnd, graceMinutes: graceOf(restaurant),
    }),
    onLeave,
    canMark: canMarkFrom({ employed, onLeave, marks }),
  };
}

/** `month` is 'YYYY-MM'; days after `todayYmd` are not listed. */
export async function myAttendance({ restaurantId, staffId, restaurant, month, todayYmd }) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const ymds = [];
  for (let d = 1; d <= last; d += 1) {
    const ymd = `${month}-${String(d).padStart(2, '0')}`;
    if (ymd <= todayYmd) ymds.push(ymd);
  }
  if (!ymds.length) return { days: [] };
  const sid = oid(staffId);
  const [employment, docs, leaves] = await Promise.all([
    StaffEmployment.findOne({ restaurantId, staffId: sid }).lean(),
    DailyAttendance.find({ restaurantId, date: { $gte: dateOf(ymds[0]), $lte: dateOf(ymds[ymds.length - 1]) } })
      .select('date status entries').lean(),
    LeaveRequest.find({
      restaurantId, staffId: sid, status: 'approved', fromYmd: { $lte: ymds[ymds.length - 1] }, toYmd: { $gte: ymds[0] },
    }).lean(),
  ]);
  const docByYmd = new Map(docs.map((d) => [d.date.toISOString().slice(0, 10), d]));
  const grace = graceOf(restaurant);
  const days = [];
  for (const ymd of ymds) {
    const date = dateOf(ymd);
    const doc = docByYmd.get(ymd);
    const locked = doc?.status === 'locked';
    const entry = doc?.entries?.find((e) => String(e.staffId) === String(sid)) || null;
    const leave = leaveCovering(leaves, ymd);
    if (!entry && !(employment && isEmployedOn(employment, date))) continue;
    // A locked day is the record; an open day yields to approved leave (R2).
    if (leave && !locked) {
      days.push({ ymd, status: 'leave', inTime: null, outTime: null, timing: timingFor({}), leaveType: leave.leaveType });
      continue;
    }
    const e = entry || buildPrefillEntries([employment], date)[0];
    days.push({
      ymd, status: e.status, inTime: e.inTime ?? null, outTime: e.outTime ?? null,
      timing: timingFor({
        inTime: e.inTime, outTime: e.outTime, dutyStart: employment?.dutyStart, dutyEnd: employment?.dutyEnd, graceMinutes: grace,
      }),
      leaveType: e.leaveType ?? null,
    });
  }
  return { days };
}

export async function myMoney({ restaurantId, staffId }) {
  const all = await StaffAdjustment.find({ restaurantId, staffId: oid(staffId) }).sort({ occurredAt: -1 }).lean();
  return {
    advanceBalance: computeBalances(all).advanceOutstanding,
    rows: all.filter((r) => !r.voided?.isVoided).map((r) => ({
      kind: r.kind, amount: r.amount, date: r.occurredAt, status: r.approval?.status ?? null,
      reason: r.note || '', opsCaseId: r.opsCaseId ?? null,
    })),
  };
}

/** A run is shown to staff on the same terms `payslip` hands the owner a PDF. */
const slipVisible = (run) => run.status === 'paid' || run.approval?.ledgerApplied;

export async function myPayslips({ restaurantId, staffId }) {
  const runs = await PayRun.find({ restaurantId, status: { $in: ['approved', 'paid'] }, 'lines.staffId': oid(staffId) })
    .sort({ 'period.year': -1, 'period.month': -1 }).lean();
  return {
    runs: runs.filter(slipVisible).flatMap((run) => {
      const line = run.lines.find((l) => String(l.staffId) === String(staffId));
      if (!line || line.held === true) return [];
      return [{ runId: String(run._id), year: run.period.year, month: run.period.month, status: run.status, netPay: line.netPay }];
    }),
  };
}

/** The run and ONLY the caller's own line, or null (the controller answers 404). */
export async function myPayslipLine({ restaurantId, staffId, runId }) {
  if (!mongoose.Types.ObjectId.isValid(runId)) return null;
  const run = await PayRun.findOne({ _id: runId, restaurantId }).lean();
  if (!run || run.status === 'draft' || !slipVisible(run)) return null;
  const line = (run.lines || []).find((l) => String(l.staffId) === String(staffId));
  if (!line || line.held === true) return null;
  return { run, line };
}

export async function myOpsScore({ restaurantId, staffId, days, todayYmd }) {
  const since = new Date(dateOf(todayYmd).getTime() - (days - 1) * 86400000).toISOString().slice(0, 10);
  const rows = await OpsOutcome.find({ restaurantId, staffId: oid(staffId), ymd: { $gte: since, $lte: todayYmd } })
    .select('outcome').lean();
  const n = (o) => rows.filter((r) => r.outcome === o).length;
  const done = n('done'); const late = n('late'); const missed = n('missed'); const sentBack = n('sent_back');
  const owed = rows.length;
  // Same rate as the People report (opsPeopleReport.service.js): late counts as done.
  return { done, late, missed, sentBack, rate: owed ? Math.round(((done + late) / owed) * 100) : null };
}

export async function teamToday({ restaurantId, restaurant, ymd }) {
  const date = dateOf(ymd);
  const dow = date.getUTCDay();
  const { live } = await liveEmployments(restaurantId);
  const employed = live.filter((e) => isEmployedOn(e, date));
  const ids = employed.map((e) => e.staffId);
  const [staff, day, leaves, marks] = await Promise.all([
    Staff.find({ _id: { $in: ids } }).select('name role').lean(),
    DailyAttendance.findOne({ restaurantId, date }).select('entries').lean(),
    LeaveRequest.find({ restaurantId, staffId: { $in: ids }, status: 'approved', fromYmd: { $lte: ymd }, toYmd: { $gte: ymd } }).lean(),
    AttendanceMark.find({ restaurantId, date, staffId: { $in: ids } }).select('staffId kind accepted source createdAt').lean(),
  ]);
  const staffById = new Map(staff.map((s) => [String(s._id), s]));
  const grace = graceOf(restaurant);
  const people = employed.map((emp) => {
    const key = String(emp.staffId);
    const mine = marks.filter((m) => String(m.staffId) === key).sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    const accepted = mine.filter((m) => m.accepted);
    const entry = day?.entries?.find((e) => String(e.staffId) === key);
    const hasIn = accepted.some((m) => m.kind === 'in');
    const hasOut = accepted.some((m) => m.kind === 'out');
    const inTime = hasIn || entry ? entry?.inTime ?? null : null;
    const outTime = hasOut || entry ? entry?.outTime ?? null : null;
    let status;
    if (leaves.some((l) => String(l.staffId) === key)) status = 'leave';
    else if (!hasIn && Array.isArray(emp.weeklyOff) && emp.weeklyOff.includes(dow)) status = 'week_off';
    else if (!hasIn) status = 'not_in';
    else {
      const lastIn = accepted.map((m) => m.kind).lastIndexOf('in');
      status = accepted.slice(lastIn + 1).some((m) => m.kind === 'out') ? 'out' : 'in';
    }
    const s = staffById.get(key);
    return {
      staffId: key, name: s?.name || null, role: s?.role || null, status, inTime, outTime,
      timing: timingFor({ inTime, outTime, dutyStart: emp.dutyStart, dutyEnd: emp.dutyEnd, graceMinutes: grace }),
      lastMarkSource: mine.length ? mine[mine.length - 1].source ?? null : null,
    };
  });
  people.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return { ymd, people };
}


/**
 * My Ops: today's checklist entries and one-off tasks that are mine — by name
 * or by my role. Same "mine" rule as the dashboard's task list (`visibleTo`),
 * and the runs/tasks are the same lazily-materialised ones the dashboard
 * reads, so nothing here duplicates that logic. Doing them goes through the
 * existing tick / submit / photo endpoints.
 *
 * `sentBack` on a checklist entry is always null: a run entry has no review
 * step to send it back from. A sent-back one-off task is `status: 'flagged'`
 * with its reason in `flagReason`.
 */
export async function myOpsToday({ restaurantId, user }) {
  const ymd = opsTodayYmd();
  const runs = await materialiseAll(restaurantId, ymd);
  await materialiseTasks(restaurantId, ymd);
  const processes = await OpsProcess.find({ restaurantId }).select('categories');
  const catsByProcess = new Map(processes.map((p) => [String(p._id), p.categories || []]));

  const checklist = [];
  for (const r of runs) {
    const cats = catsByProcess.get(String(r.processId)) || [];
    for (const e of visibleTo(r.entries, user)) {
      const category = e.category || (e.get?.('phase') ?? e.phase) || null;
      checklist.push({
        runId: String(r._id), taskId: String(e.taskId), label: e.label, category,
        dueBy: cats.find((c) => c.key === category)?.dueBy || '',
        requiresPhoto: e.proof === 'photo', requiresNote: e.proof === 'note',
        done: e.status === 'done', doneByName: e.doneByName || '',
        photoUrls: entryPhotos(e), sentBack: null,
      });
    }
  }

  const rows = await OpsTask.find({ restaurantId, dueYmd: ymd }).sort({ _id: 1 }).lean();
  const tasks = visibleTo(rows, user).map((t) => ({
    _id: t._id, title: t.title, details: t.details || '', dueYmd: t.dueYmd, dueTime: t.dueTime || '',
    status: t.status, proof: t.proof, flagReason: t.flagReason || '', history: t.history || [],
  }));
  return { date: ymd, checklist, tasks };
}
