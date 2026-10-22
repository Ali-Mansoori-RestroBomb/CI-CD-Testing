// server/src/controllers/payroll.controller.js
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import PayRun from '../models/PayRun.js';
import { PAYROLL_RULE_DEFAULTS, resolvePayrollRules } from '../services/payrollRules.service.js';
import { buildDraft, totalsFor } from '../services/payrollRun.service.js';
import { periodLabel } from '../services/payrollPeriod.service.js';
import { businessDateIST } from '../services/drawerClose.service.js';
import { applyLedgerForLine } from '../services/payrollLedger.service.js';
import { toPaise } from '../services/payrollRules.service.js';
import Expense from '../models/Expense.js';
import ExpenseCategory from '../models/ExpenseCategory.js';
import { PAY_RUN_PAYMENT_MODES } from '../models/PayRun.js';
import { generatePayslipPdf } from '../services/payslip.service.js';
import { stringify } from 'csv-stringify/sync';
import StaffEmployment from '../models/StaffEmployment.js';
import { buildPayoutRows, PAYOUT_COLUMNS } from '../services/payoutSheet.service.js';
import { csvSafe } from './dataExport.controller.js';
import { monthBounds } from '../services/payrollPeriod.service.js';

const RULE_KEYS = Object.keys(PAYROLL_RULE_DEFAULTS);

/**
 * Ceilings the ENGINE does not impose.
 *
 * `resolvePayrollRules` refuses a value below zero or outside an enum, which
 * is all a pure module can reasonably assert. It cannot know that an overtime
 * multiplier of 40, or a recovery cap of 900%, is not a policy anybody meant —
 * and both resolve happily, then produce a payslip that cannot be defended.
 * The upper bounds live at the door instead, matching the `min`/`max` on the
 * schema so a value refused here is also a value the schema would refuse.
 */
export const RULE_LIMITS = {
  lateGraceMinutes: 720,
  latesPerDayCut: 31,
  halfDayThresholdHours: 24,
  overtimeMultiplier: 5,
  paidLeavePerYear: 365,
  advanceRecoveryMaxPercent: 100,
};

export function assertRestaurantMatch(req) {
  const { restaurantId } = req.params;
  if (req.user?.restaurantId && String(req.user.restaurantId) !== String(restaurantId)) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

/**
 * The one place an error in this file becomes a status code.
 *
 * `LedgerBusyError` (409) reaches here from Task 6's approval path — the same
 * contention signal C1's controller maps, for the same reason: the caller is
 * being asked to retry a write that is momentarily unsafe, not told the server
 * is broken.
 */
export function respondToError(err, res, next) {
  if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
  if (err.status === 409) return res.status(409).json({ error: err.message });
  if (err.name === 'ValidationError' || err.name === 'CastError') {
    return res.status(400).json({ error: err.message });
  }
  return next(err);
}

/** Stored rules resolved over the defaults, so a caller always sees a complete set. */
export async function getRules(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const r = await Restaurant.findById(restaurantId).select('settings.payroll').lean();
    if (!r) return res.status(404).json({ error: 'No such restaurant' });
    return res.json({ rules: resolvePayrollRules(r.settings?.payroll) });
  } catch (err) {
    return respondToError(err, res, next);
  }
}

/**
 * Edit the knobs. Touches no existing run: every run carries its own
 * `rulesSnapshot`, so March stays computed under March's rules for ever.
 */
export async function putRules(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const incoming = (req.body?.rules && typeof req.body.rules === 'object' && !Array.isArray(req.body.rules))
      ? req.body.rules
      : null;
    if (!incoming) return res.status(400).json({ error: 'rules must be an object' });

    const unknown = Object.keys(incoming).filter((k) => !RULE_KEYS.includes(k));
    if (unknown.length) {
      return res.status(400).json({ error: `Unknown payroll rule: ${unknown.join(', ')}` });
    }

    const stored = (await Restaurant.findById(restaurantId).select('settings.payroll').lean())?.settings?.payroll;
    if (!stored && !(await Restaurant.exists({ _id: restaurantId }))) {
      return res.status(404).json({ error: 'No such restaurant' });
    }

    let rules;
    try {
      rules = resolvePayrollRules({ ...stored, ...incoming });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
    for (const [key, max] of Object.entries(RULE_LIMITS)) {
      if (rules[key] > max) {
        return res.status(400).json({ error: `${key} must be ${max} or less, got ${rules[key]}` });
      }
    }

    // Every knob is written, not only the ones sent: a partially stored rule
    // set is one whose meaning changes when a default changes in code.
    const $set = {};
    for (const key of RULE_KEYS) $set[`settings.payroll.${key}`] = rules[key];
    await Restaurant.updateOne({ _id: restaurantId }, { $set }, { runValidators: true });

    return res.json({ rules });
  } catch (err) {
    return respondToError(err, res, next);
  }
}

/** `:year/:month` off the path, or null when they are not a real period. */
function parsePeriod(params) {
  const year = Number(params?.year);
  const month = Number(params?.month);
  if (!Number.isInteger(year) || year < 2000 || year > 2200) return null;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  return { year, month };
}

/**
 * A month that has not started yet has no attendance and never will have any
 * for this period. Project A refuses a future DATE for the same reason: what
 * is planned belongs to the roster project, which is not built.
 *
 * The CURRENT month is allowed — a mid-month draft is a legitimate preview,
 * and its blockers will say the register is incomplete.
 */
function isFuturePeriod({ year, month }) {
  const today = new Date(businessDateIST(new Date()));
  const thisMonth = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1);
  return Date.UTC(year, month - 1, 1) > thisMonth;
}

const scopedRun = (req) => PayRun.findOne({
  _id: mongoose.Types.ObjectId.isValid(String(req.params.runId)) ? req.params.runId : new mongoose.Types.ObjectId(),
  restaurantId: req.params.restaurantId,
});

/**
 * Create or replace the month's draft.
 *
 * Replacement is deliberate and free: a draft has written nothing, and the
 * window before approval is exactly when corrections are cheap. Once approved,
 * the figures ARE the money that moved, so recomputing is refused rather than
 * silently restating a payslip somebody has been handed.
 *
 * The pre-check above gives the readable "September 2026 is already
 * approved…" refusal on the common path, but it is only advisory:
 * `buildDraft` is a multi-collection read that takes real time, and an
 * approval can land in the gap between that read and this write. The final
 * write is therefore CONDITIONAL — `status: 'draft'` on the update, a plain
 * `create` (never `upsert`) when there was nothing to update — the same
 * guard `deleteRun` below uses for the same reason: an approved run's
 * figures are the money that moved, and this handler must not be able to
 * silently revert that run to draft (wiping `approval`, `paidAt`,
 * `paymentMode`, `expenseId`) out from under the C1 ledger rows the approval
 * already wrote.
 */
export async function computeRun(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const period = parsePeriod(req.params);
    if (!period) return res.status(400).json({ error: 'Period must be /:year/:month, year 2000-2200 and month 1-12' });
    if (isFuturePeriod(period)) {
      return res.status(400).json({ error: 'Cannot run payroll for a future month' });
    }

    const existing = await PayRun.findOne({
      restaurantId, 'period.year': period.year, 'period.month': period.month,
    }).select('status').lean();
    if (existing && existing.status !== 'draft') {
      return res.status(409).json({
        error: `${periodLabel(period)} is already ${existing.status} and cannot be recomputed. A correction rides the next period.`,
      });
    }

    const draft = await buildDraft({ restaurantId, period });

    const fields = {
      status: 'draft',
      rulesSnapshot: draft.rulesSnapshot,
      lines: draft.lines,
      totals: draft.totals,
      blockers: draft.blockers,
      approval: { status: 'pending', by: null, byName: '', at: null, ledgerApplied: false },
      paidAt: null, paymentMode: null, expenseId: null,
      computedAt: new Date(),
      computedBy: req.user?.id ?? null,
    };

    let run;
    if (existing) {
      // Conditional on `status: 'draft'`, no `upsert`: a null result means
      // this run stopped being a draft while `buildDraft` was reading, and
      // that must be refused, not silently reverted.
      run = await PayRun.findOneAndUpdate(
        { _id: existing._id, restaurantId, status: 'draft' },
        { $set: fields },
        { new: true, runValidators: true }
      ).lean();
      if (!run) {
        return res.status(409).json({
          error: `${periodLabel(period)} stopped being a draft while this was computing. A correction rides the next period.`,
        });
      }
    } else {
      try {
        const created = await PayRun.create({
          restaurantId, period: { year: period.year, month: period.month }, ...fields,
        });
        run = created.toObject();
      } catch (err) {
        // The unique (restaurantId, period.year, period.month) index is the
        // contention signal here, the same way ledgerLock.service.js treats a
        // duplicate key as its own lock: another request created this
        // month's run while this one was still computing.
        if (err.code === 11000) {
          return res.status(409).json({
            error: `${periodLabel(period)} was just computed by another request. Refresh and try again.`,
          });
        }
        throw err;
      }
    }

    return res.json({ run, label: periodLabel(period) });
  } catch (err) {
    return respondToError(err, res, next);
  }
}

/**
 * The month picker's history. `lines` are projected OUT: the list is the one
 * payroll response that does not need them, and shipping every wage in the
 * store to render a row of totals is a habit worth not forming.
 */
export async function listRuns(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const runs = await PayRun.find({ restaurantId })
      .select('-lines')
      .sort({ 'period.year': -1, 'period.month': -1 })
      .limit(36)
      .lean();
    return res.json({ runs: runs.map((r) => ({ ...r, label: periodLabel(r.period) })) });
  } catch (err) {
    return respondToError(err, res, next);
  }
}

export async function getRun(req, res, next) {
  try {
    assertRestaurantMatch(req);
    const run = await scopedRun(req).lean();
    if (!run) return res.status(404).json({ error: 'No such pay run' });
    return res.json({ run, label: periodLabel(run.period) });
  } catch (err) {
    return respondToError(err, res, next);
  }
}

/** Draft only. Anything further along has moved money in the C1 ledger. */
export async function deleteRun(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const head = await scopedRun(req).select('status period').lean();
    if (!head) return res.status(404).json({ error: 'No such pay run' });
    if (head.status !== 'draft') {
      return res.status(409).json({ error: `A pay run that is already ${head.status} cannot be deleted` });
    }
    // Conditional, not `deleteOne({_id})`: an approval landing between the read
    // and the delete must not lose to it.
    const gone = await PayRun.findOneAndDelete({ _id: head._id, restaurantId, status: 'draft' }).lean();
    if (!gone) return res.status(409).json({ error: 'This pay run is no longer a draft' });
    return res.json({ deleted: true });
  } catch (err) {
    return respondToError(err, res, next);
  }
}

const ymd = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);

/** Human wording for a refusal, naming what has to be fixed and where. */
function describeBlockers(blockers) {
  const byReason = new Map();
  for (const b of blockers) {
    if (!byReason.has(b.reason)) byReason.set(b.reason, []);
    if (b.date) byReason.get(b.reason).push(ymd(b.date));
  }
  const phrase = {
    no_wage: 'somebody has no wage set',
    no_attendance: 'no attendance is locked for this month',
    partial_attendance: 'some days of this month are not locked yet',
    incomplete_attendance: 'attendance is incomplete',
    missing_hours: 'an hourly worker has no out-time',
  };
  return [...byReason.entries()]
    .map(([reason, dates]) => {
      const where = dates.length ? ` (${[...new Set(dates)].sort().join(', ')})` : '';
      return `${phrase[reason] || reason}${where}`;
    })
    .join('; ');
}

const isHeld = (line) => line?.held === true;

/** The run-level blocker list, rebuilt from the lines still held. */
function heldBlockers(lines) {
  return lines.filter(isHeld).flatMap((l) => (l.blockers || []).map((b) => ({
    date: b.date ?? null, staffId: l.staffId, reason: b.reason,
  })));
}

/**
 * The lines an approval would write, and how many people it newly approves.
 *
 * FIRST approval (a draft): every fresh line, the blocked ones held.
 *
 * SUPPLEMENTARY approval (an approved run with people held): lines already
 * approved are kept EXACTLY as frozen — their figures are money that moved —
 * and only the held ones are re-read from the fresh computation. One whose
 * blocker is gone joins the run; one still blocked stays held with today's
 * blockers; one who no longer appears at all (deleted since) is dropped, as
 * there is nobody left to pay.
 */
function linesForApproval({ run, fresh, supplementary }) {
  if (!supplementary) {
    const lines = fresh.lines.map((l) => ({ ...l, held: !l.payable, ledgerApplied: false }));
    return { lines, added: lines.filter((l) => !isHeld(l)).length };
  }
  const freshByStaff = new Map(fresh.lines.map((l) => [String(l.staffId), l]));
  const lines = [];
  let added = 0;
  for (const line of run.lines || []) {
    if (!isHeld(line)) {
      // Settled: the run's `approval.ledgerApplied` is true to get here.
      // Stamped explicitly because a line written before the per-line flag
      // existed carries no value, and the ledger loop must never revisit it.
      lines.push({ ...line, ledgerApplied: true });
      continue;
    }
    const now = freshByStaff.get(String(line.staffId));
    if (!now) continue;
    if (now.payable) {
      lines.push({ ...now, held: false, ledgerApplied: false });
      added += 1;
    } else {
      lines.push({ ...now, held: true, ledgerApplied: false });
    }
  }
  return { lines, added };
}

/**
 * Freeze the month and consume the C1 ledger. Owner only.
 *
 * Approval is PARTIAL. Somebody with a blocker is held — kept on the run with
 * their blockers, outside its totals, with no payslip or payout row — and
 * everybody cleared is approved without waiting for them. Approving the run
 * again once a held person's blocker is fixed adds them (a supplementary
 * approval). Only a run where NOBODY is cleared is refused outright.
 *
 * Order is load-bearing:
 *
 *  1. RECOMPUTE from locked attendance. The stored draft is a preview — it may
 *     have been computed before an advance was approved, or before a day was
 *     locked — and a preview must never be what gets paid. A supplementary
 *     approval recomputes under the run's own `rulesSnapshot`, so the people
 *     it adds are priced by the same rules as the people already frozen.
 *  2. Hold every line carrying a blocker, naming the dates. Guessing an
 *     hourly worker's hours is inventing the number this whole system exists
 *     to stop people inventing.
 *  3. Compare-and-set, BEFORE any ledger write: `draft -> approved` for a
 *     first approval; for a supplementary one, the run as it was read
 *     (`updatedAt`) with its ledger settled. Two approvals racing must not
 *     both reach the ledger; the loser gets a 409.
 *  4. Per person, under the per-person lease, write the recovery rows — for
 *     lines not held and not already `ledgerApplied`, and nobody else.
 *  5. Persist the committed figures and set `approval.ledgerApplied`.
 *
 * A crash between 3 and 5 leaves an approved run whose ledger is unconsumed.
 * Calling this again resumes from step 4, and `applyLedgerForLine` is
 * idempotent on `payRunId`, so nothing is claimed twice.
 */
export async function approveRun(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    let run = await scopedRun(req).lean();
    if (!run) return res.status(404).json({ error: 'No such pay run' });
    if (run.status === 'paid') {
      return res.status(409).json({ error: 'This pay run is already paid' });
    }
    const settled = run.status === 'approved' && run.approval?.ledgerApplied;
    if (settled && !(run.lines || []).some(isHeld)) {
      return res.status(409).json({ error: 'This pay run is already approved' });
    }

    const actor = { userId: req.user?.id ?? null, name: req.user?.name || '' };

    if (run.status === 'draft' || settled) {
      const supplementary = run.status !== 'draft';
      const fresh = await buildDraft({
        restaurantId, period: run.period, rules: supplementary ? run.rulesSnapshot : undefined,
      });
      const { lines, added } = linesForApproval({ run, fresh, supplementary });
      const blockers = heldBlockers(lines);

      if (added === 0 && blockers.length) {
        return res.status(400).json({
          error: supplementary
            ? `Nobody held on this run can be approved yet — ${describeBlockers(blockers)}.`
            : `This month cannot be approved yet — ${describeBlockers(blockers)}.`,
          // Passed through as-is: `computeRun` and `getRun` both return
          // `PayRun.blockers` with full `Date` values, and giving this one
          // refusal a different shape (date-only strings) would mean the same
          // field means two things depending which endpoint answered.
          blockers,
        });
      }

      const at = new Date();
      const cas = supplementary
        ? await PayRun.findOneAndUpdate(
          {
            _id: run._id, restaurantId, status: 'approved', 'approval.ledgerApplied': true, updatedAt: run.updatedAt,
          },
          { $set: { lines, totals: totalsFor(lines), blockers, 'approval.ledgerApplied': false } },
          { new: true, runValidators: true }
        ).lean()
        : await PayRun.findOneAndUpdate(
          { _id: run._id, restaurantId, status: 'draft' },
          {
            $set: {
              status: 'approved',
              rulesSnapshot: fresh.rulesSnapshot,
              lines,
              totals: totalsFor(lines),
              blockers,
              computedAt: at,
              computedBy: actor.userId,
              approval: {
                status: 'approved', by: actor.userId, byName: actor.name, at, ledgerApplied: false,
              },
            },
          },
          { new: true, runValidators: true }
        ).lean();
      if (!cas) {
        return res.status(409).json({
          error: supplementary
            ? 'This pay run changed while it was being approved — refresh and try again'
            : 'This pay run is no longer a draft',
        });
      }
      run = cas;
    }

    const lines = [];
    for (const line of run.lines) {
      if (isHeld(line) || line.ledgerApplied) {
        lines.push(line);
        continue;
      }
      // Sequential, not Promise.all: each call takes a lease and does two or
      // three round trips, and a store's whole team is twenty people. Parallel
      // leases would buy milliseconds and lose the readable failure.
      // eslint-disable-next-line no-await-in-loop
      const applied = await applyLedgerForLine({
        restaurantId, payRunId: run._id, line, rules: run.rulesSnapshot, actor,
      });
      lines.push({
        ...line,
        advanceRecovered: applied.advanceRecovered,
        overRecoveryReturned: applied.overRecoveryReturned,
        penaltyDeducted: applied.penaltyDeducted,
        penaltyAdjustmentIds: applied.penaltyAdjustmentIds,
        netPay: applied.netPay,
        adjustmentIds: applied.adjustmentIds,
        ledgerApplied: true,
      });
    }

    const final = await PayRun.findOneAndUpdate(
      { _id: run._id, restaurantId, status: 'approved' },
      { $set: { lines, totals: totalsFor(lines), 'approval.ledgerApplied': true } },
      { new: true, runValidators: true }
    ).lean();
    if (!final) return res.status(409).json({ error: 'This pay run changed while it was being approved' });

    return res.json({ run: final, label: periodLabel(final.period) });
  } catch (err) {
    return respondToError(err, res, next);
  }
}

const SALARY_CATEGORY_NAME = 'Salary / Wages';

/**
 * Mark the run paid and post it to the books. Owner only. Terminal.
 *
 * ONE expense for the run's net total, not one per person: per-person detail
 * lives on the run and its payslips, and twenty expense rows a month would
 * bury the rest of the P&L to duplicate data that is already better held
 * elsewhere. `pnlGroup: 'labour'` picks it up, and Labour % stops being a
 * figure the owner types in by hand — which is the reason this whole programme
 * exists.
 *
 * The claim IS the compare-and-set. The expense id is minted BEFORE any write
 * and folded into whichever conditional update grants the right to create
 * it — the `approved -> paid` transition on a fresh pay, or its own
 * conditional update on `expenseId: null` when repairing a run that is
 * already `paid` but never claimed one. Exactly one caller ever wins that
 * write, even when two calls race. The `Expense` is then created WITH that
 * pre-allocated `_id`, which is what makes the create itself idempotent: a
 * duplicate-key error means it already exists and is silently accepted,
 * never mistaken for a second row.
 *
 * Residual, stated plainly: a crash (or a slow writer losing a race) between
 * the claim landing and the create committing leaves a run naming an expense
 * that does not exist yet. Calling pay again does not read `expenseId` as
 * "done" — a `paid` run's claim is only trusted once the `Expense` it names
 * is confirmed to exist; if it does not, the SAME id is reused for the
 * create rather than minting a new one. A dangling reference on one screen
 * is recoverable; a second row double-counted into Labour % is not — the
 * inversion is deliberate.
 */
export async function payRun(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const paymentMode = String(req.body?.paymentMode || '');
    // `payroll` is excluded by the enum on purpose: that mode describes a
    // recovery moving INSIDE the C1 ledger, never how the business paid wages
    // out. `Expense.paymentMode` would refuse it anyway.
    if (!PAY_RUN_PAYMENT_MODES.includes(paymentMode)) {
      return res.status(400).json({ error: `paymentMode must be one of ${PAY_RUN_PAYMENT_MODES.join(', ')}` });
    }

    const run = await scopedRun(req).lean();
    if (!run) return res.status(404).json({ error: 'No such pay run' });
    if (run.status === 'draft') {
      return res.status(409).json({ error: 'Approve this pay run before paying it' });
    }
    if (run.status === 'approved' && !run.approval?.ledgerApplied) {
      return res.status(409).json({ error: 'This pay run is not fully approved yet — approve it again to finish' });
    }
    // Paid is terminal: nothing can be approved onto the run afterwards, so
    // marking it paid with somebody still held would drop their month's
    // wages from the system for good. The cleared people are not waiting on
    // this — their payslips and payout rows exist from approval.
    const heldCount = run.status === 'approved' ? (run.lines || []).filter(isHeld).length : 0;
    if (heldCount) {
      return res.status(409).json({
        error: `${heldCount === 1 ? '1 person is' : `${heldCount} people are`} still held on this run — fix their blockers and approve again before marking it paid`,
      });
    }
    // "Already paid" only really means done once the expense it claimed
    // actually exists — a claimed-but-uncreated id (see doc comment above)
    // must stay recoverable, never be read as finished.
    if (run.status === 'paid' && run.expenseId) {
      const settled = await Expense.exists({ _id: run.expenseId, restaurantId });
      if (settled) return res.status(409).json({ error: 'This pay run is already paid' });
    }

    // A1 (finding I1): the labour cost is the wage EARNED, not net pay. Net
    // is wage minus an advance repayment, and an advance is a receivable,
    // not a cost — posting net understates Labour % by every rupee
    // recovered, permanently, in the flattering direction. `totals.gross` is
    // NOT the right figure either: it can include a blocked line's
    // incentives while that line's `grossBeforeRecovery` is 0, so the two
    // are never reconcilable — Σ `grossBeforeRecovery` is. A run recovered
    // down to zero net pay still has a real labour cost, so the guard reads
    // the same figure.
    const grossEarned = toPaise(run.lines.filter((l) => !isHeld(l)).reduce((s, l) => s + (l.grossBeforeRecovery || 0), 0));
    const needsExpense = grossEarned > 0;
    let category = null;
    if (needsExpense) {
      category = await ExpenseCategory.findOne({
        name: SALARY_CATEGORY_NAME, archived: { $ne: true },
        $or: [{ restaurantId: null }, { restaurantId }],
      }).select('_id').lean();
      if (!category) {
        // Checked BEFORE any claim or write: a run marked paid (or left
        // claiming an id) with no expense behind it is a month missing from
        // the P&L, and nothing on the screen would say so.
        return res.status(400).json({
          error: `The "${SALARY_CATEGORY_NAME}" expense category is missing. Run \`npm run seed:expense-categories\` and pay this run again.`,
        });
      }
    }

    const paidAt = new Date();
    let final = run;
    let claimedId = null;

    if (run.status !== 'paid') {
      // Fresh pay: mint the id now and fold the claim into the SAME
      // compare-and-set that flips the status, so "flip to paid" and "win the
      // right to create the expense" are one atomic write, not two.
      claimedId = needsExpense ? new mongoose.Types.ObjectId() : null;
      final = await PayRun.findOneAndUpdate(
        { _id: run._id, restaurantId, status: 'approved' },
        { $set: { status: 'paid', paidAt, paymentMode, expenseId: claimedId } },
        { new: true, runValidators: true }
      ).lean();
      if (!final) return res.status(409).json({ error: 'This pay run changed while it was being paid' });
    } else if (run.expenseId) {
      // Orphaned claim: `run.expenseId` is set but `Expense.exists` above
      // found nothing under it. Reuse the SAME id — never mint a new one —
      // so the create below is a repair, not a second expense.
      claimedId = needsExpense ? run.expenseId : null;
    } else if (needsExpense) {
      // Paid, but never claimed at all (an earlier attempt crashed before
      // any claim landed). Claim with its own conditional update so two
      // concurrent repairs cannot both win the right to create.
      const mintedId = new mongoose.Types.ObjectId();
      const claim = await PayRun.findOneAndUpdate(
        { _id: run._id, restaurantId, expenseId: null },
        { $set: { expenseId: mintedId } },
        { new: true }
      ).lean();
      if (claim) {
        final = claim;
        claimedId = mintedId;
      } else {
        // Someone else claimed it first — the expense is theirs to create.
        final = await scopedRun(req).lean();
      }
    }
    // else: paid, expenseId null, nothing owed — nothing to claim or create.

    if (claimedId) {
      try {
        await Expense.create({
          _id: claimedId,
          restaurantId,
          type: 'expense',
          // A1: the wage EARNED (Σ grossBeforeRecovery), not net pay — see
          // the comment on `needsExpense` above for why net understates
          // Labour %.
          amount: grossEarned,
          // A3 (finding N4): dated to the LAST DAY of the period this run
          // pays for, not the day it was paid. Payroll runs once a month has
          // closed, so `occurredAt: paidAt` buckets every run into the month
          // AFTER the one it pays for, while `pnl.service.js` buckets
          // revenue by service date — Labour % would be a month out, every
          // store, every month. `paidAt` stays on the run itself for cash
          // flow; this is the accrual date.
          occurredAt: monthBounds(run.period.year, run.period.month).to,
          // A2 (finding N1): a month of wages is never a same-day till
          // event. Without this, `Expense`'s schema default `'drawer'`
          // applies and `drawerClose.service.js` / `shift.controller.js`
          // subtract cash expenses with `cashSource: { $ne: 'reserve' }`
          // from expected cash — a cash pay run would report a whole
          // month's wages as one evening's shortfall. Unconditional: for a
          // non-cash `paymentMode` this field is not read at all, so there
          // is no mode where 'reserve' is the wrong answer.
          cashSource: 'reserve',
          category: category._id,
          subCategory: `Payroll ${periodLabel(run.period)}`,
          paymentMode,
          paidTo: `Team payroll — ${periodLabel(run.period)}`,
          recordedBy: { userId: req.user?.id ?? null, name: req.user?.name || '', role: req.user?.role || '' },
          approval: {
            status: 'approved', by: req.user?.id ?? null, byName: req.user?.name || '', at: paidAt, note: '',
          },
          notes: `Pay run for ${periodLabel(run.period)} — ${run.totals.headcount} people`,
        });
      } catch (err) {
        if (err.code !== 11000) throw err;
        // Already created under this id — a concurrent claimant (or an
        // earlier attempt) beat us to the insert. Nothing further to do.
      }
    }

    return res.json({ run: final, label: periodLabel(final.period) });
  } catch (err) {
    return respondToError(err, res, next);
  }
}

/**
 * One person's payslip. Approved or paid runs only — a draft payslip is a
 * document that can change after somebody has been handed it.
 *
 * Delivery is out of scope: sending salary data over the Baileys WhatsApp
 * transport needs an opt-out and a failure path, and the surface staff would
 * read it on is project B.
 */
export async function payslip(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const run = await scopedRun(req).lean();
    if (!run) return res.status(404).json({ error: 'No such pay run' });
    if (run.status === 'draft') {
      return res.status(400).json({ error: 'A payslip is only available once the run is approved' });
    }
    // A4 (finding N2): `approveRun` flips `draft -> approved` BEFORE the
    // ledger write and leaves `approval.ledgerApplied: false` on a mid-loop
    // `LedgerBusyError` — `payRun` already refuses that state (see its own
    // guard above); this document handed out `line.netPay` /
    // `advanceRecovered` as final while they were still the unlocked
    // preview. Same guard, same wording, the door that was missing it.
    if (!(run.status === 'paid' || run.approval?.ledgerApplied)) {
      return res.status(409).json({ error: 'This pay run is not fully approved yet — approve it again to finish' });
    }

    const line = (run.lines || []).find((l) => String(l.staffId) === String(req.params.staffId));
    if (!line) return res.status(404).json({ error: 'This person has no line on this pay run' });
    if (isHeld(line)) {
      return res.status(409).json({ error: 'This person is held on this pay run — fix their blockers and approve the run again first' });
    }

    const restaurant = await Restaurant.findById(restaurantId).select('name address gstin').lean();
    const buffer = await generatePayslipPdf({ restaurant, period: run.period, line });

    const slug = String(line.name || 'staff').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'staff';
    const stamp = `${run.period.year}-${String(run.period.month).padStart(2, '0')}`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="payslip-${slug}-${stamp}.pdf"`);
    return res.send(buffer);
  } catch (err) {
    return respondToError(err, res, next);
  }
}

/**
 * The payout sheet. Approved or paid runs only — a draft is not something to
 * pay from.
 *
 * `csvSafe` is imported rather than re-implemented: a staff name is free text
 * and a spreadsheet executes a cell beginning `=`, `+`, `-` or `@`. One
 * definition of that guard, in `dataExport.controller.js`, is the point —
 * a second copy is how one of them stops being fixed.
 */
export async function payoutSheet(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const run = await scopedRun(req).lean();
    if (!run) return res.status(404).json({ error: 'No such pay run' });
    if (run.status === 'draft') {
      return res.status(400).json({ error: 'A payout sheet is only available once the run is approved' });
    }
    // A4 (finding N2): same guard as `payslip` — a half-approved run
    // (`approved` with `approval.ledgerApplied: false`) still has
    // `line.netPay` at the unlocked preview figure. Refuse it here too.
    if (!(run.status === 'paid' || run.approval?.ledgerApplied)) {
      return res.status(409).json({ error: 'This pay run is not fully approved yet — approve it again to finish' });
    }

    const employments = await StaffEmployment.find({ restaurantId })
      .select('staffId bankAccountNumber bankIfsc').lean();
    const rows = buildPayoutRows({ run, employments }).map((row) => {
      const safe = {};
      for (const key of PAYOUT_COLUMNS) {
        // A6 (finding N5): `accountNumber` is exempt from `csvSafe` here,
        // and ONLY here — this is not a relaxation of the formula-injection
        // guard generally, just this one column. `buildPayoutRows` (see its
        // own comment) prefixes a non-empty account number with a leading
        // tab so a spreadsheet reads a 16-18 digit account as text instead
        // of coercing it to `1.23457E+17` and dropping leading zeros.
        // `csvSafe`'s regex matches a leading `\t` too, so leaving the guard
        // on would prefix `'` and destroy that escape — `'	123...` no
        // longer starts with a tab. Exempting is safe because the field is
        // validated `/^\d{9,18}$/` at `staffEmployment.controller.js`, the
        // only door that writes it, and can never begin with `= + - @`.
        safe[key] = key === 'accountNumber' ? row[key] : csvSafe(row[key]);
      }
      return safe;
    });

    const stamp = `${run.period.year}-${String(run.period.month).padStart(2, '0')}`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="payout-${stamp}.csv"`);
    return res.send(stringify(rows, { header: true, columns: PAYOUT_COLUMNS }));
  } catch (err) {
    return respondToError(err, res, next);
  }
}
