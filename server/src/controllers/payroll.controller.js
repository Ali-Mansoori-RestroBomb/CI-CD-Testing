// server/src/controllers/payroll.controller.js
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import PayRun from '../models/PayRun.js';
import { PAYROLL_RULE_DEFAULTS, resolvePayrollRules } from '../services/payrollRules.service.js';
import { buildDraft } from '../services/payrollRun.service.js';
import { periodLabel } from '../services/payrollPeriod.service.js';
import { businessDateIST } from '../services/drawerClose.service.js';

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
