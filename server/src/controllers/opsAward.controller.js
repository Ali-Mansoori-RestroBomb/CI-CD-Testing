import OpsAward from '../models/OpsAward.js';
import Staff from '../models/Staff.js';
import { staffActor } from '../services/opsActor.service.js';
import { isValidYmd } from '../services/opsRecurrence.service.js';

/**
 * Recording that somebody was recognised for a period.
 *
 * DELIBERATELY imports nothing that notifies. The award is silent: it goes on
 * the person's record, and whoever gave it decides how and whether to tell
 * them. `opsAward.controller.test.js` asserts that absence, so a later
 * "improvement" that pings the employee has to be a decision somebody takes on
 * purpose rather than one that arrives with a helpful import.
 */

const MAX_REASON = 500;

/** What is wrong with an award request, as one sentence, or null. */
export function awardProblem(body = {}) {
  if (!body.staffId) return 'Choose who this is for.';
  const from = String(body.periodFrom || '').trim();
  const to = String(body.periodTo || '').trim();
  if (!isValidYmd(from) || !isValidYmd(to)) return 'Give the period as two dates.';
  if (from > to) return 'The period must start before it ends.';
  if (String(body.reason || '').length > MAX_REASON) return `Keep the reason shorter than ${MAX_REASON} characters.`;
  return null;
}

/** Awards overlapping a range. Used to mark who already holds one. */
export async function listAwards(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    const from = String(req.query.from || '').trim();
    const to = String(req.query.to || '').trim();
    const q = { restaurantId };
    // Overlap, not containment: an award for July is relevant to a report
    // covering the 15th to the 20th, and requiring containment would hide it.
    if (isValidYmd(from) && isValidYmd(to)) {
      q.periodFrom = { $lte: to };
      q.periodTo = { $gte: from };
    }
    const awards = await OpsAward.find(q).sort({ awardedAt: -1 }).lean();
    res.json({ awards });
  } catch (err) { next(err); }
}

/**
 * Record one. Idempotent per person-and-period: a second click returns the
 * first row rather than a duplicate-key error the user would have to interpret.
 */
export async function createAward(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    const problem = awardProblem(req.body);
    if (problem) return res.status(400).json({ error: problem });

    const { staffId, periodFrom, periodTo } = req.body;
    const existing = await OpsAward.findOne({ restaurantId, staffId, periodFrom, periodTo }).lean();
    if (existing) return res.status(200).json({ award: existing, alreadyAwarded: true });

    // staffId comes from the request, so the lookup is scoped to THIS outlet:
    // another outlet's staff must miss, not match-then-be-named.
    const staff = await Staff.findOne({ _id: staffId, restaurantId }).select('name').lean();
    if (!staff) return res.status(404).json({ error: 'That person is not on this outlet’s team.' });

    const doc = await OpsAward.create({
      restaurantId,
      staffId,
      staffName: staff.name || '',
      periodFrom,
      periodTo,
      reason: String(req.body.reason || '').trim(),
      awardedBy: await staffActor(req),
    });
    res.status(201).json({ award: doc.toObject() });
  } catch (err) { next(err); }
}

/** Recorded in error — remove it. Whoever can give one can take it back. */
export async function deleteAward(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    const doc = await OpsAward.findOneAndDelete({ _id: req.params.awardId, restaurantId });
    if (!doc) return res.status(404).json({ error: 'Award not found.' });
    res.json({ ok: true });
  } catch (err) { next(err); }
}
