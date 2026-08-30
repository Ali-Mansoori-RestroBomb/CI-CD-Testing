import Restaurant from '../models/Restaurant.js';
import {
  loadComplianceItems, buildComplianceReport, rangeProblem, defaultRange,
} from '../services/opsCompliance.service.js';
import { todayYmd } from '../services/opsRecurrence.service.js';

/**
 * Resolve the requested window, or say what is wrong with it.
 *
 * Pure and exported so the default and the cap are testable without Express.
 * Each half falls back independently: the screen has two date inputs and a
 * caller that has only changed one must not get a 400 for the other.
 */
export function reportRange(query = {}, today = todayYmd()) {
  const d = defaultRange(today);
  const from = String(query.from || '').trim() || d.from;
  const to = String(query.to || '').trim() || d.to;
  return { from, to, problem: rangeProblem(from, to) };
}

/** GET /restaurants/:rid/ops/report?from&to */
export async function getReport(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    // The outlet's own business day decides what counts as a PAST day, and
    // therefore what is never_fired rather than merely pending.
    const r = await Restaurant.findById(restaurantId).select('settings.timezone').lean();
    const today = todayYmd(r?.settings?.timezone || 'Asia/Kolkata');

    const { from, to, problem } = reportRange(req.query, today);
    if (problem) return res.status(400).json({ error: problem });

    const items = await loadComplianceItems(restaurantId, from, to, today);
    res.json(buildComplianceReport({ items, from, to }));
  } catch (err) { next(err); }
}
