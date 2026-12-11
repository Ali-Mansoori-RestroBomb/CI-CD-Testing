import mongoose from 'mongoose';
import Recipe from '../../models/v2/Recipe.js';
import { loadCostBook } from './ingredientCost.js';
import { toBaseQuantity } from '../../utils/unitConvert.js';
import { resolveLineQuantity } from '../../utils/resolveLineQuantity.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function lineCost(line, variantKey, book) {
  const ing = book.byId.get(String(line.ingredientId));
  if (!ing) return 0;
  const raw = resolveLineQuantity(
    { quantity: line.qty, variantQuantities: (line.variants || []).map((v) => ({ variantKey: v.key, variantLabel: v.label, quantity: v.qty })) },
    variantKey ? { variantKey } : {},
  );
  const qty = toBaseQuantity(raw, line.unit || ing.unit, ing.unit);
  return qty * book.usableCost(String(line.ingredientId));
}

/**
 * Cost of one portion of each dish on a v2 outlet (D7): the dish's item-scope
 * recipe, channel-conditioned lines left out. `cost` is the unsized dish;
 * `byVariant` prices each size a line names.
 */
export async function dishCosts(restaurantId, { menuItemIds } = {}) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const filter = { restaurantId: rid, scope: 'item' };
  if (menuItemIds) filter.match = { $in: menuItemIds.map(String) };
  const [recipes, book] = await Promise.all([Recipe.find(filter).select('match lines').lean(), loadCostBook(rid)]);
  const out = new Map();
  for (const r of recipes) {
    const lines = (r.lines || []).filter((l) => !l.when?.orderType);
    const keys = new Set();
    for (const l of lines) {
      for (const v of l.variants || []) if (v.key) keys.add(v.key);
      if (l.when?.variantKey) keys.add(l.when.variantKey);
    }
    const cost = lines.filter((l) => !l.when?.variantKey).reduce((s, l) => s + lineCost(l, null, book), 0);
    const byVariant = {};
    for (const key of keys) {
      byVariant[key] = round2(lines
        .filter((l) => !l.when?.variantKey || l.when.variantKey === key)
        .reduce((s, l) => s + lineCost(l, key, book), 0));
    }
    const missing = [...new Set(lines.map((l) => String(l.ingredientId)).filter((id) => book.isMissing(id)))]
      .map((id) => book.byId.get(id)?.name).filter(Boolean);
    out.set(String(r.match), { cost: round2(cost), byVariant, missing });
  }
  return out;
}
