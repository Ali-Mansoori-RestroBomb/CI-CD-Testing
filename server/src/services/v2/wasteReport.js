import mongoose from 'mongoose';
import Ingredient from '../../models/v2/Ingredient.js';
import StockLog from '../../models/v2/StockLog.js';
import { WASTE_REASONS, parseWasteReason } from './wasteReason.js';
import { costsAt, loadCostBook, priceWithMixFallback } from './ingredientCost.js';

/** D4: shown when a waste row carries neither a structured reason nor a note we can parse. */
export const NOT_RECORDED = 'not_recorded';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

/**
 * Waste grouped by reason (spec R6). Every waste `StockLog` row in the window
 * counts once: by its structured `reason` when present, else by parsing the
 * legacy `${reason} — ${note}` prefix (D4), else `not_recorded`. A row with no
 * stamped `unitCost` — an explicit `null`, same as absent (ingredientCost.js) —
 * is valued at `costsAt(end)`, matching the stock report (Task 7).
 */
export async function buildWasteReport(restaurantId, { start, end }) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const logs = await StockLog.find({ restaurantId: rid, type: 'waste', createdAt: { $gte: start, $lt: end } })
    .select('ingredientId quantity unitCost reason note')
    .lean();

  const ids = [...new Set(logs.map((l) => String(l.ingredientId)))];
  const [ings, fallbackCost, book] = await Promise.all([
    Ingredient.find({ restaurantId: rid, _id: { $in: ids } }).select('name unit').lean(),
    costsAt(rid, ids, end),
    loadCostBook(rid),
  ]);
  const byId = new Map(ings.map((i) => [String(i._id), i]));

  const reasons = new Map();
  const cells = new Map();
  for (const l of logs) {
    const id = String(l.ingredientId);
    const reason = l.reason || parseWasteReason(l.note) || NOT_RECORDED;
    const qty = -(Number(l.quantity) || 0);
    const stamped = l.unitCost !== undefined && l.unitCost !== null ? Number(l.unitCost) : (fallbackCost.get(id) || 0);
    // I1: a mix stamped 0 (or unpriced at end) reads its recipe raw cost.
    const price = priceWithMixFallback(book, id, stamped);
    const value = qty * price;

    const r = reasons.get(reason) || { reason, entries: 0, value: 0 };
    r.entries += 1;
    r.value += value;
    reasons.set(reason, r);

    const key = `${id}|${reason}`;
    const c = cells.get(key) || {
      ingredientId: id,
      name: byId.get(id)?.name || 'Deleted ingredient',
      unit: byId.get(id)?.unit || '',
      reason,
      quantity: 0,
      value: 0,
      entries: 0,
    };
    c.quantity += qty;
    c.value += value;
    c.entries += 1;
    cells.set(key, c);
  }

  const order = [...WASTE_REASONS, NOT_RECORDED];
  const byReason = order
    .filter((r) => reasons.has(r))
    .map((r) => ({ ...reasons.get(r), value: round2(reasons.get(r).value) }));

  const rows = [...cells.values()]
    .map((c) => ({ ...c, quantity: round3(c.quantity), value: round2(c.value) }))
    .sort((a, b) => b.value - a.value);

  return {
    byReason,
    rows,
    totals: {
      value: round2(byReason.reduce((sum, r) => sum + r.value, 0)),
      entries: logs.length,
    },
  };
}
