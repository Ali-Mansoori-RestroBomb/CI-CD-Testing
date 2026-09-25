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
    memo.set(id, usable);
    return usable;
  }

  return {
    byId,
    usableCost: (id) => resolve(String(id), new Set()),
    yieldOf: (id) => Number(byId.get(String(id))?.yieldPercent) || 100,
    isMissing: (id) => byId.has(String(id)) && resolve(String(id), new Set()) === 0,
  };
}

/**
 * Raw price per stock unit of each ingredient at `at` (D3): the latest ledger
 * row before `at` that carries a price; else the newest costHistory entry at or
 * before `at` (else the oldest entry — the nearest price known); else the
 * current cost.
 */
export async function costsAt(restaurantId, ingredientIds, at) {
  const rid = oid(restaurantId);
  const ids = [...new Set(ingredientIds.map(String))];
  const out = new Map();
  if (!ids.length) return out;
  const stamped = await StockLog.aggregate([
    { $match: { restaurantId: rid, ingredientId: { $in: ids.map(oid) }, createdAt: { $lt: at }, unitCost: { $exists: true } } },
    { $sort: { createdAt: -1 } },
    { $group: { _id: '$ingredientId', unitCost: { $first: '$unitCost' } } },
  ]);
  for (const s of stamped) out.set(String(s._id), Number(s.unitCost) || 0);
  const rest = ids.filter((id) => !out.has(id));
  if (rest.length) {
    const ings = await Ingredient.find({ restaurantId: rid, _id: { $in: rest.map(oid) } }).select('cost costHistory').lean();
    for (const ing of ings) {
      const hist = [...(ing.costHistory || [])].sort((a, b) => new Date(a.at) - new Date(b.at));
      const before = hist.filter((h) => new Date(h.at) <= at);
      const pick = before.length ? before[before.length - 1] : hist[0];
      out.set(String(ing._id), Number(pick ? pick.cost : ing.cost) || 0);
    }
  }
  return out;
}
