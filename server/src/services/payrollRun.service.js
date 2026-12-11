// server/src/services/payrollRun.service.js
import Restaurant from '../models/Restaurant.js';
import Staff from '../models/Staff.js';
import StaffEmployment from '../models/StaffEmployment.js';
import DailyAttendance from '../models/DailyAttendance.js';
import StaffAdjustment from '../models/StaffAdjustment.js';
import PayRun from '../models/PayRun.js';
import { displayNameFor } from './staffDisplayName.service.js';
import { computePayLine, resolvePayrollRules, toPaise } from './payrollRules.service.js';
import { computeBalances } from './adjustmentBalance.service.js';
import { monthBounds, daysInMonth, entitlementWindowStart } from './payrollPeriod.service.js';
import { businessDateIST } from './drawerClose.service.js';

/**
 * Turning a gross figure plus two ledger balances into what actually gets paid.
 *
 * PURE, and exported, because two callers must agree to the rupee: the draft
 * previews it from balances read WITHOUT the lease, and approval commits it
 * from balances re-derived INSIDE the lease (payrollLedger.service.js). One
 * function, one arithmetic.
 *
 * `netPay` can only be zero at worst. A month whose recovery would exceed the
 * pay recovers the pay and no more — the remainder stays outstanding and rides
 * the next run, which is the whole reason the balance is derived from history
 * rather than stored.
 */
export function recoveryFor({ grossBeforeRecovery, advanceOutstanding, overRecovered, rules }) {
  const gross = Number.isFinite(grossBeforeRecovery) ? Math.max(0, grossBeforeRecovery) : 0;
  const recoverable = rules?.advanceRecoveryMode === 'capped_percent'
    ? toPaise(gross * ((rules.advanceRecoveryMaxPercent || 0) / 100))
    : gross;
  const advanceRecovered = toPaise(Math.max(0, Math.min(advanceOutstanding || 0, recoverable)));
  const overRecoveryReturned = toPaise(Math.max(0, overRecovered || 0));
  const netPay = toPaise(Math.max(0, gross - advanceRecovered) + overRecoveryReturned);
  return { advanceRecovered, overRecoveryReturned, netPay };
}

/**
 * Which Ops penalties this pay can carry, and how much they come to.
 *
 * PURE and exported for the same reason as `recoveryFor`: the draft previews
 * it and approval (payrollLedger.service.js) re-runs it fresh, under the lease,
 * against rows that may have been voided or settled in between.
 *
 * Eligible: `penalty`, approved, not voided, not settled by hand, not already
 * claimed by a pay run. Oldest `occurredAt` first, `_id` breaking ties. Whole
 * rows only, and it STOPS at the first row that does not fit — oldest first
 * means oldest first; skipping ahead to a smaller, newer penalty would settle
 * them out of order and leave the oldest debt riding for ever. Whatever does
 * not fit stays unsettled for the next run, so `totalPaise` never exceeds
 * `availablePaise` and net pay can never go below zero.
 *
 * Amounts are rupees snapped to paise (`toPaise`), like everywhere else here.
 */
export function penaltiesThatFit(rows, availablePaise) {
  const available = Number.isFinite(availablePaise) ? toPaise(Math.max(0, availablePaise)) : 0;
  const eligible = (rows || [])
    .filter((r) => r.kind === 'penalty' && r.approval?.status === 'approved' && !r.voided?.isVoided
      && r.settledAt == null && r.payRunId == null)
    .sort((a, b) => (new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime())
      || String(a._id).localeCompare(String(b._id)));

  const ids = [];
  let totalPaise = 0;
  for (const r of eligible) {
    const next = toPaise(totalPaise + r.amount);
    if (next > available) break;
    ids.push(r._id);
    totalPaise = next;
  }
  return { ids, totalPaise };
}

/**
 * A run's totals, over the lines it COMMITS — a held line (blocked at
 * approval, waiting for its blocker to be fixed) is a preview, not money the
 * run has agreed to move, so it is left out. On a draft no line is held and
 * this is every line.
 */
export function totalsFor(lines) {
  const counted = (lines || []).filter((l) => !l.held);
  const sum = (fn) => toPaise(counted.reduce((total, l) => total + fn(l), 0));
  return {
    // Earnings BEFORE deductions. NOT a sum of `grossBeforeRecovery`, which
    // is already net of them — adding the two meanings together is the trap
    // the spec names explicitly.
    gross: sum((l) => l.earnings.base + l.earnings.overtime + l.earnings.incentives),
    deductions: sum((l) => l.deductions.reduce((s, d) => s + d.amount, 0)),
    incentives: sum((l) => l.earnings.incentives),
    advanceRecovered: sum((l) => l.advanceRecovered),
    // "Ops penalties" — deducted AFTER recovery, so deliberately not part of
    // `deductions` (which `grossBeforeRecovery` is already net of).
    penalties: sum((l) => l.penaltyDeducted || 0),
    netPay: sum((l) => l.netPay),
    headcount: counted.length,
  };
}

/** The restaurant's stored rules, resolved over the defaults. */
export async function loadRules(restaurantId) {
  const r = await Restaurant.findById(restaurantId).select('settings.payroll').lean();
  return resolvePayrollRules(r?.settings?.payroll);
}

const atMidnightUTC = (d) => {
  const x = new Date(d);
  return Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate());
};

/**
 * Did this employment overlap the period at all?
 *
 * Derived from the CALENDAR, exactly as `computeBase` derives the employed
 * window — never by asking whether the person has attendance rows.
 * `attendancePrefill.service.js` builds the register through `isEmployedOn`,
 * so somebody who joined on the 15th has no row for the 1st-14th, and any
 * reasoning that counts rows concludes they were never employed at all.
 */
function overlapsPeriod(employment, from, to) {
  const joined = employment.joinedOn ? atMidnightUTC(employment.joinedOn) : null;
  const exited = employment.exitedOn ? atMidnightUTC(employment.exitedOn) : null;
  if (joined !== null && joined > atMidnightUTC(to)) return false;
  if (exited !== null && exited < atMidnightUTC(from)) return false;
  return true;
}

const ymdUTC = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * Who payroll still has to answer for, and until when.
 *
 * DELETING a team member (`staff.controller.js:remove`) hard-deletes the
 * `Staff` document but keeps them on the payroll: what they worked is still
 * owed (BUG-022/023), and removal stamps `exitedOn` with that day so the
 * register and this run both stop there. Someone removed BEFORE that stamp
 * existed has no `exitedOn` at all, and their register rows simply stop —
 * left alone they read as partial attendance for ever, a blocker nobody can
 * clear because the People page cannot show them. With no date to go on, the
 * last locked day carrying them this month is taken as their exit; nothing
 * this month means they had already gone, and they are not a line.
 *
 * DEACTIVATING is the soft delete, and it is different: somebody deactivated
 * on the 12th worked the 1st-12th and is owed that. The prefill
 * (`liveEmployments`) stops carrying them from deactivation onwards, so the
 * deactivation date is treated as an exit date — the earlier of it and any
 * `exitedOn` already recorded. Deactivated before the month began means not
 * a line at all, exactly like an `exitedOn` before the month. If the
 * deactivation day's register is locked WITHOUT them on it (deactivated before
 * that day's register opened), they last worked the day before.
 *
 * A legacy deactivation with no `deactivatedAt` has no date to cap at; such a
 * person is kept only if the month's locked registers carry them at all.
 */
function payableEmployments({ employments, staffById, entriesByStaff, lockedDates }) {
  const out = [];
  for (const employment of employments) {
    const key = String(employment.staffId);
    const staff = staffById.get(key);
    if (!staff) {
      if (employment.exitedOn) { out.push(employment); continue; }
      const worked = (entriesByStaff.get(key) || []).map((e) => new Date(e.date).getTime());
      if (!worked.length) continue;
      out.push({ ...employment, exitedOn: new Date(Math.max(...worked)) });
      continue;
    }
    if (staff.isActive !== false) { out.push(employment); continue; }

    if (!staff.deactivatedAt) {
      if ((entriesByStaff.get(key) || []).length) out.push(employment);
      continue;
    }

    let capYmd = businessDateIST(new Date(staff.deactivatedAt));
    const workedThatDay = (entriesByStaff.get(key) || []).some((e) => ymdUTC(e.date) === capYmd);
    if (!workedThatDay && lockedDates.has(capYmd)) {
      const d = new Date(`${capYmd}T00:00:00.000Z`);
      d.setUTCDate(d.getUTCDate() - 1);
      capYmd = ymdUTC(d);
    }
    const cap = new Date(`${capYmd}T00:00:00.000Z`);
    const exitedOn = employment.exitedOn && atMidnightUTC(employment.exitedOn) < cap.getTime()
      ? employment.exitedOn
      : cap;
    // A cap BEFORE their own joining date (deactivated, then the record was
    // edited) leaves no window at all — not a line.
    if (employment.joinedOn && atMidnightUTC(employment.joinedOn) > atMidnightUTC(exitedOn)) continue;
    out.push({ ...employment, exitedOn });
  }
  return out;
}

/**
 * How much paid leave each person has already used this entitlement year,
 * before this period began.
 *
 * Counted as "a leave day the manager did not mark UNPAID": `leavePaid: true`
 * is a manager saying this one's on me, which the spec says still consumes the
 * allowance, and `null` means the rules decided — and they decide in date
 * order, so an earlier month's `null` leave was paid unless the allowance was
 * already gone. Counting it this way can only ever over-count a person who
 * exhausted their allowance mid-year, which is the same answer the engine
 * reaches anyway once `leaveUsed >= paidLeavePerYear`.
 *
 * ONE query for everybody, from the earliest window any of them has. Per-person
 * windows differ only under `joining_anniversary`, so each person's own start
 * is applied while counting rather than by querying twenty times.
 */
async function paidLeaveByStaff({ restaurantId, employments, rules, period, from }) {
  const windowByStaff = new Map(
    employments.map((e) => [String(e.staffId), entitlementWindowStart({ rules, period, joinedOn: e.joinedOn })])
  );
  const earliest = [...windowByStaff.values()].reduce(
    (min, d) => (min === null || d < min ? d : min), null
  );
  const used = new Map();
  if (!earliest || earliest >= from) return used;

  const priorDays = await DailyAttendance.find({
    restaurantId, status: 'locked', date: { $gte: earliest, $lt: from },
  }).select('date entries').lean();

  for (const day of priorDays) {
    for (const entry of day.entries || []) {
      if (entry.status !== 'leave' || entry.leavePaid === false) continue;
      const key = String(entry.staffId);
      const windowStart = windowByStaff.get(key);
      if (!windowStart || new Date(day.date) < windowStart) continue;
      used.set(key, (used.get(key) || 0) + 1);
    }
  }
  return used;
}

/**
 * One month, one restaurant, every payable person — computed, never persisted.
 *
 * Reads the C1 balances WITHOUT the lease, deliberately: a draft moves no
 * money, and queueing a preview behind a per-person lease would make opening
 * a month contend with an owner approving an advance. Approval re-derives them
 * under the lease, and the draft's figure is never an input to it.
 */
export async function buildDraft({ restaurantId, period, rules: rawRules }) {
  const rules = rawRules ? resolvePayrollRules(rawRules) : await loadRules(restaurantId);
  const { from, to } = monthBounds(period.year, period.month);
  const enginePeriod = { year: period.year, month: period.month, daysInMonth: daysInMonth(period.year, period.month) };

  const [allEmployments, staff, lockedDays, ledgerRows] = await Promise.all([
    StaffEmployment.find({ restaurantId }).lean(),
    Staff.find({ restaurantId }).select('name isActive deactivatedAt').lean(),
    DailyAttendance.find({ restaurantId, status: 'locked', date: { $gte: from, $lte: to } })
      .select('date entries').lean(),
    // Unpaginated, like C1's own list: a balance derived from a PAGE of the
    // history is not a balance. A restaurant records a handful of advances a
    // month, not a stream of orders.
    StaffAdjustment.find({ restaurantId }).lean(),
  ]);

  const staffById = new Map(staff.map((s) => [String(s._id), s]));

  // Attendance entries, per person, each carrying the date of the day it came
  // from — the engine classifies by date and cannot see the parent document.
  const entriesByStaff = new Map();
  for (const day of lockedDays) {
    for (const entry of day.entries || []) {
      const key = String(entry.staffId);
      if (!entriesByStaff.has(key)) entriesByStaff.set(key, []);
      entriesByStaff.get(key).push({ ...entry, date: new Date(day.date) });
    }
  }
  const lockedDates = new Set(lockedDays.map((d) => new Date(d.date).toISOString().slice(0, 10)));

  const employments = payableEmployments({
    employments: allEmployments, staffById, entriesByStaff, lockedDates,
  }).filter((e) => overlapsPeriod(e, from, to));

  // A person whose Staff login was deleted is still on the payroll (their
  // employment and attendance outlive it), but a name looked up through Staff
  // alone came back '' — and the payroll page fell back to the raw ObjectId
  // (BUG-022). Recover it: the snapshot taken at removal (formerName), else
  // the name an earlier pay run copied while they still existed, else a
  // plain label. Only the orphans pay for the extra read.
  const orphanIds = employments.map((e) => String(e.staffId)).filter((id) => !staffById.has(id));
  const priorNameById = new Map();
  if (orphanIds.length) {
    const priorRuns = await PayRun.find({ restaurantId, 'lines.staffId': { $in: orphanIds } })
      .sort({ 'period.year': -1, 'period.month': -1 }).select('lines.staffId lines.name').lean();
    for (const run of priorRuns) {
      for (const l of run.lines || []) {
        const id = String(l.staffId);
        if (orphanIds.includes(id) && l.name && !priorNameById.has(id)) priorNameById.set(id, l.name);
      }
    }
  }
  const nameFor = (employment) => {
    const key = String(employment.staffId);
    return displayNameFor({
      staff: staffById.get(key), employment, snapshot: priorNameById.get(key),
    }).name;
  };


  const rowsByStaff = new Map();
  for (const row of ledgerRows) {
    const key = String(row.staffId);
    if (!rowsByStaff.has(key)) rowsByStaff.set(key, []);
    rowsByStaff.get(key).push(row);
  }

  const leaveUsed = await paidLeaveByStaff({ restaurantId, employments, rules, period, from });

  const lines = [];
  const blockers = [];

  for (const employment of employments) {
    const key = String(employment.staffId);
    const rows = rowsByStaff.get(key) || [];
    const { advanceOutstanding, overRecovered } = computeBalances(rows);

    // Approved, unpaid, un-voided incentives — the same test C1's
    // `computeBalances` applies for `incentiveOwed`, kept here because the run
    // also needs the row IDS so approval can stamp exactly these.
    const incentiveRows = rows.filter(
      (r) => r.kind === 'incentive' && r.paidAt == null
        && r.approval?.status === 'approved' && !r.voided?.isVoided
    );
    const incentiveTotal = toPaise(incentiveRows.reduce((sum, r) => sum + r.amount, 0));

    const computed = computePayLine({
      employment,
      days: entriesByStaff.get(key) || [],
      rules,
      period: enginePeriod,
      paidLeaveAlreadyTaken: leaveUsed.get(key) || 0,
      incentiveTotal,
    });

    const recovery = recoveryFor({
      grossBeforeRecovery: computed.gross, advanceOutstanding, overRecovered, rules,
    });
    // Ops penalties come out of what is left AFTER advance recovery (and after
    // any over-recovery is returned) — never below zero.
    const penalties = penaltiesThatFit(rows, recovery.netPay);

    lines.push({
      staffId: employment.staffId,
      name: nameFor(employment),
      designation: employment.designation || '',
      wageBasis: employment.wageBasis ?? null,
      wageAmount: Number.isFinite(employment.wageAmount) ? employment.wageAmount : null,
      dayCounts: computed.dayCounts,
      hoursWorked: computed.work.hoursWorked,
      shiftCount: computed.work.shiftCount,
      earnings: computed.earnings,
      deductions: computed.deductions,
      grossBeforeRecovery: computed.gross,
      ...recovery,
      penaltyDeducted: penalties.totalPaise,
      penaltyAdjustmentIds: penalties.ids,
      netPay: toPaise(Math.max(0, recovery.netPay - penalties.totalPaise)),
      adjustmentIds: incentiveRows.map((r) => r._id),
      payable: computed.payable,
      blockers: computed.blockers.map((b) => ({ date: b.date ?? null, reason: b.reason })),
    });

    for (const b of computed.blockers) {
      blockers.push({ date: b.date ?? null, staffId: employment.staffId, reason: b.reason });
    }
  }

  return {
    rulesSnapshot: rules,
    lines,
    totals: totalsFor(lines),
    blockers,
  };
}
