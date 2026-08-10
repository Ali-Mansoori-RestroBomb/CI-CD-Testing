import mongoose from 'mongoose';
import IngredientV2 from '../../models/v2/Ingredient.js';
import RecipeV2 from '../../models/v2/Recipe.js';
import { toBaseQuantity } from '../../utils/unitConvert.js';
import { resolveLineQuantity } from '../../utils/resolveLineQuantity.js';

/**
 * How many portions the given recipe lines can yield from current stock.
 *
 * Pure and I/O-free so the engine and every read model can share it. The
 * legacy read model computed this with the raw line quantity and no unit
 * conversion — off by 1000x on a gram line against a kg ingredient — while
 * the engine converted correctly. One function removes that whole class.
 *
 * @param {Array<{ ingredientId: any, qty: number, unit?: string, variants?: Array }>} lines
 * @param {Map<string, { stock: number, unit: string, isActive?: boolean }>} ingredientById
 * @param {{ variantKey?: string, variantLabel?: string }} [variant]
 * @returns {number} portions; 0 when blocked, Infinity when nothing constrains it
 */
export function servableFromLines(lines, ingredientById, variant = {}) {
  if (!Array.isArray(lines) || lines.length === 0) return 0;

  let min = Infinity;
  for (const line of lines) {
    const ing = ingredientById.get(String(line.ingredientId));
    if (!ing || ing.isActive === false) return 0;

    // resolveLineQuantity expects `quantity`/`variantQuantities`; v2 lines use
    // `qty`/`variants`. Adapt rather than duplicating the resolution logic.
    const raw = resolveLineQuantity(
      {
        quantity: line.qty,
        variantQuantities: (line.variants || []).map((v) => ({
          variantKey: v.key, variantLabel: v.label, quantity: v.qty,
        })),
      },
      variant,
    );
    const perPortion = toBaseQuantity(raw, line.unit, ing.unit);
    // A zero/negative row is garbage config, not a sold-out signal.
    if (perPortion <= 0) continue;

    // Round the ratio before flooring: 0.3 / (100 * 0.001) is 2.9999999999999996
    // in IEEE754, not 3 — floor()ing the raw division would silently undercount.
    const ratio = (Number(ing.stock) || 0) / perPortion;
    const capacity = Math.floor(Math.round(ratio * 1e6) / 1e6);
    if (capacity < min) min = capacity;
  }
  return min;
}

/**
 * Every variant descriptor a rule's lines mention, de-duplicated.
 *
 * A descriptor is `{ variantKey, variantLabel }` because `resolveLineQuantity`
 * matches on either — a v2 line's `variants[]` entry may carry a key, a label,
 * or both, and the legacy data this migrates from is full of label-only rows
 * (migrate-inventory-v2.js maps `variantQuantities` straight across). Keying the
 * dedup on `key|lowercased label` is legacy's own rule, verbatim.
 *
 * @param {Array<{ variants?: Array<{ key?: string, label?: string }> }>} lines
 * @returns {Array<{ variantKey?: string, variantLabel?: string }>}
 */
export function variantDescriptors(lines) {
  const seen = new Set();
  const out = [];
  for (const line of lines || []) {
    for (const v of line.variants || []) {
      const id = `${v.key || ''}|${(v.label || '').toLowerCase()}`;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ variantKey: v.key, variantLabel: v.label });
    }
  }
  return out;
}

/**
 * Can this rule still yield a portion of SOMETHING it defines?
 *
 * The question a menu flag asks, which is not the question `servableFromLines`
 * answers. That one prices one variant; a dish is one row on the menu and stays
 * orderable while any of its sizes is makeable. A Biryani whose rule reads
 * base 100 g / Half 60 g / Full 100 g against 80 g of rice is a Half the kitchen
 * can still cook, so darkening it on the base quantity is a lost sale on a dish
 * that exists. Legacy folds exactly this way (stockMutator.service.js, "treat the
 * dish available if ANY variant is servable") and the deduction side already
 * resolves the ordered variant (orderScopes.js), so anything else here would take
 * a Half off the menu and then deduct 60 g for one.
 *
 * A rule whose lines declare no variants is just the base computation.
 *
 * @param {Array} lines
 * @param {Map<string, { stock: number, unit: string, isActive?: boolean }>} ingredientById
 * @returns {boolean}
 */
export function isServableAnyVariant(lines, ingredientById) {
  const variants = variantDescriptors(lines);
  if (!variants.length) return servableFromLines(lines, ingredientById) > 0;
  return variants.some((v) => servableFromLines(lines, ingredientById, v) > 0);
}

/**
 * Portions servable for one menu item, from its item-scope rule.
 *
 * Returns Infinity only when the item has no rule at all — an item nobody
 * has given a recipe is not gated by stock, and must not read as sold out.
 * A rule that exists but has zero lines is different: an empty rule cannot
 * serve anything, so it falls through to servableFromLines([], ...) → 0.
 *
 * @param {string|ObjectId} restaurantId
 * @param {string|ObjectId} menuItemId
 * @param {{ variantKey?: string, variantLabel?: string }} [variant]
 * @returns {Promise<number>}
 */
export async function servable(restaurantId, menuItemId, variant = {}) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const rule = await RecipeV2.findOne({
    restaurantId: rid, scope: 'item', match: String(menuItemId),
  }).lean();
  if (!rule) return Infinity;

  const lines = rule.lines || [];
  const ids = lines.map((l) => l.ingredientId);
  const ings = ids.length
    ? await IngredientV2.find({ _id: { $in: ids }, restaurantId: rid })
        .select('_id stock unit isActive')
        .lean()
    : [];
  const byId = new Map(ings.map((i) => [String(i._id), i]));

  return servableFromLines(lines, byId, variant);
}
