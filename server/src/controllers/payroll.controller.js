// server/src/controllers/payroll.controller.js
import Restaurant from '../models/Restaurant.js';
import { PAYROLL_RULE_DEFAULTS, resolvePayrollRules } from '../services/payrollRules.service.js';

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
