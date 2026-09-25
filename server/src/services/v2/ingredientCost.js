import mongoose from 'mongoose';
import Ingredient from '../../models/v2/Ingredient.js';
import Recipe from '../../models/v2/Recipe.js';
import StockLog from '../../models/v2/StockLog.js';
import { toBaseQuantity } from '../../utils/unitConvert.js';

const round6 = (n) => Math.round((Number(n) || 0) * 1e6) / 1e6;
const oid = (id) => new mongoose.Types.ObjectId(String(id));

/** Spec §4.4: 1 kg of onion at 85 % yield gives 0.85 kg usable, so each usable kg costs cost ÷ 0.85. */
export function toUsableCost(rawCost, yieldPercent) {
  const y = Math.min(100, Math.max(1, Number(yieldPercent) || 100));
  return round6(((Number(rawCost) || 0) * 100) / y);
}

/**
 * What one usable stock unit of each ingredient costs, for one outlet.
 * A mix with a production recipe is costed from its inputs (D6); a mix that
 * contains itself is cut at the repeat rather than recursed forever.
 */
export async function loadCostBook(restaurantId) {
  const rid = oid(restaurantId);
  const [ingredients, productions] = await Promise.all([
    Ingredient.find({ restaurantId: rid }).select('name unit cost yieldPercent kind').lean(),
    Recipe.find({ restaurantId: rid, scope: 'production' }).select('match lines yield').lean(),
  ]);
  const byId = new Map(ingredients.map((i) => [String(i._id), i]));
  const recipeFor = new Map(productions.map((r) => [String(r.match), r]));
  const memo = new Map();
  const rawMemo = new Map();

  function resolve(id, visiting) {
    if (memo.has(id)) return memo.get(id);
    const ing = byId.get(id);
    if (!ing) return 0;
    let raw = Number(ing.cost) || 0;
    const recipe = ing.kind === 'made' ? recipeFor.get(id) : null;
    if (recipe && (recipe.lines || []).length) {
      visiting.add(id);
      let batch = 0;
      for (const line of recipe.lines) {
        const inputId = String(line.ingredientId);
        const input = byId.get(inputId);
        if (!input || visiting.has(inputId)) continue;
        const qty = toBaseQuantity(Number(line.qty) || 0, line.unit || input.unit, input.unit);
        batch += qty * resolve(inputId, visiting);
      }
      visiting.delete(id);
      const perUnit = batch / (Number(recipe.yield) || 1);
      if (perUnit > 0) raw = perUnit;
    }
    const usable = toUsableCost(raw, ing.yieldPercent);
    rawMemo.set(id, round6(raw));
    memo.set(id, usable);
    return usable;
  }

  return {
    byId,
    usableCost: (id) => resolve(String(id), new Set()),
    /** Price per stock unit before yield — the same basis as a ledger `unitCost` stamp (D3). */
    rawCost: (id) => {
      resolve(String(id), new Set());
      return rawMemo.get(String(id)) || 0;
    },
    yieldOf: (id) => Number(byId.get(String(id))?.yieldPercent) || 100,
    isMissing: (id) => byId.has(String(id)) && resolve(String(id), new Set()) === 0,
  };
}

/**
 * Final review I1: every ledger row on a mix is stamped `unitCost: 0` (D6 — a
 * mix's own cost is usually unset), so a report reading stamps or `costsAt`
 * would value mixes at ₹0 while P&L COGS and dish cost price them from their
 * recipe. A report calls this with the price it would otherwise use: a
 * positive price is kept; a 0/unpriced price on a `kind: 'made'` ingredient
 * falls back to the cost book's raw (pre-yield) per-unit cost. Non-mixes are
 * untouched. Uses today's recipe cost, not the cost at the report date.
 */
export function priceWithMixFallback(book, id, price) {
  const p = Number(price) || 0;
  if (p > 0) return p;
  return book.byId.get(String(id))?.kind === 'made' ? book.rawCost(id) : p;
}

/**
 * Raw price per stock unit of each ingredient at `at` (D3, amended Fix round 1
 * ⚠️→fix): the NEWER of (the latest stamped ledger row before `at`, by its own
 * `createdAt`) and (the latest costHistory entry at or before `at`, by its own
 * `at`) — an ingredient that moved at cost 0 and was priced later via an edit
 * must read the edit's price, not the stale stamped 0. Only when neither
 * exists: the earliest costHistory entry (the nearest price known), else the
 * current cost.
 *
 * `unitCost: { $type: 'number' }`, not `$exists: true` (Fix round 1, minor #3):
 * an explicit `unitCost: null` means "stamped but the price is unknown", the
 * same as absent — reading it as a literal 0 would silently undercost.
 */
export async function costsAt(restaurantId, ingredientIds, at) {
  const rid = oid(restaurantId);
  const ids = [...new Set(ingredientIds.map(String))];
  const out = new Map();
  if (!ids.length) return out;

  const stamped = await StockLog.aggregate([
    { $match: { restaurantId: rid, ingredientId: { $in: ids.map(oid) }, createdAt: { $lt: at }, unitCost: { $type: 'number' } } },
    { $sort: { createdAt: -1 } },
    { $group: { _id: '$ingredientId', unitCost: { $first: '$unitCost' }, at: { $first: '$createdAt' } } },
  ]);
  const stampedById = new Map(stamped.map((s) => [String(s._id), { cost: Number(s.unitCost) || 0, at: s.at }]));

  const ings = await Ingredient.find({ restaurantId: rid, _id: { $in: ids.map(oid) } }).select('cost costHistory').lean();
  const ingById = new Map(ings.map((i) => [String(i._id), i]));

  for (const id of ids) {
    const stampedEntry = stampedById.get(id);
    const ing = ingById.get(id);

    let historyEntry = null;
    let earliestHistory = null;
    if (ing) {
      const hist = [...(ing.costHistory || [])].sort((a, b) => new Date(a.at) - new Date(b.at));
      earliestHistory = hist.length ? hist[0] : null;
      const before = hist.filter((h) => new Date(h.at) <= at);
      historyEntry = before.length ? before[before.length - 1] : null;
    }

    if (stampedEntry && historyEntry) {
      const useHistory = new Date(historyEntry.at) > new Date(stampedEntry.at);
      out.set(id, Number(useHistory ? historyEntry.cost : stampedEntry.cost) || 0);
    } else if (stampedEntry) {
      out.set(id, stampedEntry.cost);
    } else if (historyEntry) {
      out.set(id, Number(historyEntry.cost) || 0);
    } else if (ing) {
      // Neither a stamped ledger row nor an in-window history entry — fall
      // back to the earliest known price, else the ingredient's current cost.
      out.set(id, Number(earliestHistory ? earliestHistory.cost : ing.cost) || 0);
    }
    // else: no stamped row and no owned Ingredient found — no entry, per the
    // existing contract (callers read `.get(id) || 0`).
  }
  return out;
}
