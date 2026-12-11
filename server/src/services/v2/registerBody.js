import mongoose from 'mongoose';
import StockLog from '../../models/v2/StockLog.js';
import Ingredient from '../../models/v2/Ingredient.js';
import Restaurant from '../../models/Restaurant.js';
import { computeVariance } from './variance.js';

const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

/** Default auto-close: 03:00 outlet time (spec D5). */
export const AUTO_CLOSE_DEFAULT_MINUTES = 3 * 60;

/**
 * Minutes after local midnight at which yesterday's register auto-closes:
 * 03:00, or businessDayStart + 1h when that is later — spec D5. Capped at
 * 23:59 so a late business-day start never rolls the close into the next day.
 */
export function autoCloseMinutes(businessDayStart) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(businessDayStart || ''));
  const start = m ? Number(m[1]) * 60 + Number(m[2]) : 0;
  return Math.min(Math.max(AUTO_CLOSE_DEFAULT_MINUTES, start + 60), 23 * 60 + 59);
}

/** 185 → '03:05'. */
export function formatClock(minutes) {
  const h = Math.floor(minutes / 60);
  const mm = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/**
 * Ledger movement for these ingredients since the register was opened.
 *
 * `waste` and `adjustment` are deliberately in neither bucket. Waste is stock
 * leaving for a reason the operator already recorded, and an adjustment is a
 * previous count — folding either into `theoretical` would let the register
 * explain away the very discrepancies it exists to surface.
 *
 * @returns {Promise<Map<string, {purchases:number, theoretical:number}>>}
 */
export async function movementSince(restaurantId, ingredientIds, since) {
  const rows = await StockLog.aggregate([
    {
      $match: {
        restaurantId: new mongoose.Types.ObjectId(String(restaurantId)),
        ingredientId: { $in: ingredientIds.map((id) => new mongoose.Types.ObjectId(String(id))) },
        createdAt: { $gte: since },
        type: { $in: ['purchase', 'production', 'consumption'] },
      },
    },
    {
      $group: {
        _id: { ingredientId: '$ingredientId', type: '$type' },
        total: { $sum: '$quantity' },
      },
    },
  ]);

  const byId = new Map();
  for (const r of rows) {
    const key = String(r._id.ingredientId);
    const acc = byId.get(key) || { purchases: 0, theoretical: 0 };
    if (r._id.type === 'consumption') acc.theoretical += Math.abs(r.total);
    else acc.purchases += r.total;
    byId.set(key, acc);
  }
  return byId;
}

/**
 * Build the response body from a register document. Shared by `getRegister`
 * and `patchRegister` — the two handlers that hand a register's current state
 * back to the client — so those two agree on one shape and the variance maths
 * has exactly one implementation. `reopenRegister` never calls this (it works
 * off a `.lean()` projection and returns a `{ ok, reversed }` summary of its
 * own), and `submitRegister` computes its own `body` up front with this same
 * function but then returns a DIFFERENT shape (`{ ok, applied, submitId,
 * amber, red }`) — not every handler's response looks like this one's.
 */
export async function buildRegisterBody(restaurantId, doc, dateParam) {
  const ingredientIds = doc.entries.map((e) => e.ingredientId);
  const [names, movement, totalActive, outlet] = await Promise.all([
    Ingredient.find({ _id: { $in: ingredientIds }, restaurantId }).select('name').lean(),
    movementSince(restaurantId, ingredientIds, doc.openedAt || doc.createdAt),
    Ingredient.countDocuments({ restaurantId, isActive: true }),
    Restaurant.findById(restaurantId).select('settings.businessDayStart').lean(),
  ]);
  const nameById = new Map(names.map((n) => [String(n._id), n.name]));

  const rows = doc.entries.map((e) => {
    const m = movement.get(String(e.ingredientId)) || { purchases: 0, theoretical: 0 };
    // A count carries its own snapshot of purchases/theoretical from the moment
    // it was saved (spec §3). Rows counted before this existed, and uncounted
    // rows, use the live figures — today's behaviour.
    const pinned = e.countedAt != null && e.purchasesAtCount != null && e.theoreticalAtCount != null;
    const purchases = round3(pinned ? e.purchasesAtCount : m.purchases);
    const theoretical = round3(pinned ? e.theoreticalAtCount : m.theoretical);
    const v = computeVariance({ opening: e.opening, purchases, theoretical, counted: e.counted });
    return {
      ingredientId: String(e.ingredientId),
      name: nameById.get(String(e.ingredientId)) || '(deleted)',
      unit: e.unit,
      location: e.location || 'unassigned',
      opening: round3(e.opening),
      purchases,
      theoretical,
      expected: round3(e.opening + purchases - theoretical),
      counted: e.counted,
      countedAt: pinned ? new Date(e.countedAt).toISOString() : null,
      stockAtCount: pinned && e.stockAtCount != null ? round3(e.stockAtCount) : null,
      variance: v.variance,
      variancePercent: v.variancePercent,
      band: v.band,
      varianceReason: e.varianceReason,
      varianceNote: e.varianceNote,
    };
  });

  return {
    date: dateParam,
    status: doc.status,
    rows,
    locations: [...new Set(rows.map((r) => r.location))].sort(),
    summary: {
      due: rows.length,
      total: totalActive,
      counted: rows.filter((r) => r.counted !== null && r.counted !== undefined).length,
      amber: rows.filter((r) => r.band === 'amber').length,
      red: rows.filter((r) => r.band === 'red').length,
    },
    autoCloseTime: formatClock(autoCloseMinutes(outlet?.settings?.businessDayStart)),
    autoClosedAt: doc.autoClosedAt ? new Date(doc.autoClosedAt).toISOString() : null,
    autoSummary: doc.autoSummary
      ? { applied: doc.autoSummary.applied, uncounted: doc.autoSummary.uncounted, notExplained: doc.autoSummary.notExplained }
      : null,
  };
}
