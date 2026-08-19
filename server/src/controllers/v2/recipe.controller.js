import mongoose from 'mongoose';
import MenuItem from '../../models/MenuItem.js';
import IngredientV2 from '../../models/v2/Ingredient.js';
import Recipe from '../../models/v2/Recipe.js';
import { coverageFor } from '../../services/v2/recipeCoverage.js';

/**
 * Same shape as stock.controller.js's. Deliberately duplicated rather than
 * shared: it throws a 403 for THIS router's tenancy rule, and a shared helper
 * is how one router's rule silently becomes another's.
 */
function assertRestaurantMatch(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user?.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

const ORDER_TYPE_LABEL = { dine_in: 'Dine-in', delivery: 'Delivery', counter: 'Takeaway' };

/** `when` is absent on any line written before Slice 4.5 — .lean() skips defaults. */
const normaliseWhen = (when) => ({
  orderType: when?.orderType ?? null,
  variantKey: when?.variantKey ?? null,
});

async function matchNames(restaurantId, rules) {
  // Only `item` needs a lookup. A category rule's `match` IS the category name —
  // MenuItem.category is a plain String and there is no category model in this
  // codebase (see orderScopes.js:102-110). An option rule's match is its label.
  const itemIds = rules
    .filter((r) => r.scope === 'item' && mongoose.isValidObjectId(r.match))
    .map((r) => new mongoose.Types.ObjectId(r.match));

  const items = itemIds.length
    ? await MenuItem.find({ restaurantId, _id: { $in: itemIds } }).select('name').lean()
    : [];
  const itemById = new Map(items.map((i) => [String(i._id), i.name]));

  return (rule) => {
    if (rule.scope === 'item') return itemById.get(String(rule.match)) || 'Deleted dish';
    if (rule.scope === 'bill') return 'Every bill';
    if (rule.scope === 'order_type') return ORDER_TYPE_LABEL[rule.match] || rule.match;
    return rule.match; // category name, or option label
  };
}

export async function listRecipes(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const [coverage, rules] = await Promise.all([
      coverageFor(restaurantId),
      // `production` is excluded on purpose, not merely unhandled by matchNames:
      // nothing in v2 writes a production rule outside the one-off migration
      // script — ingredient.controller.js's deleteIngredient (~line 167) and
      // stockActions.controller.js's resolveProduction (~line 252) only ever
      // read scope: 'production'. And this editor's three tabs (Ingredients,
      // Served with, Packaging) all save a `when` condition, which
      // RecipeSchema's pre('validate') hook refuses outright on a production
      // rule. So listing one would offer a door into an editor whose save the
      // schema is guaranteed to reject — worse than not showing the door.
      Recipe.find({ restaurantId, scope: { $ne: 'production' } }).select('scope match lines yield').lean(),
    ]);
    const nameOf = await matchNames(restaurantId, rules);
    res.json({
      coverage,
      rules: rules.map((r) => ({
        _id: String(r._id),
        scope: r.scope,
        match: r.match,
        matchName: nameOf(r),
        lineCount: (r.lines || []).length,
        yield: r.yield ?? 1,
      })),
    });
  } catch (err) { next(err); }
}

export async function getRecipe(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { scope, match } = req.params;
    const rule = await Recipe.findOne({ restaurantId, scope, match: match === '-' ? '' : match }).lean();

    const lines = rule?.lines || [];
    const ids = lines.map((l) => l.ingredientId).filter(Boolean);
    const ings = ids.length
      ? await IngredientV2.find({ restaurantId, _id: { $in: ids } }).select('name unit').lean()
      : [];
    const ingById = new Map(ings.map((i) => [String(i._id), i]));

    res.json({
      exists: !!rule,
      scope,
      match: match === '-' ? '' : match,
      yield: rule?.yield ?? 1,
      lines: lines.map((l) => ({
        ingredientId: String(l.ingredientId),
        name: ingById.get(String(l.ingredientId))?.name || 'Deleted ingredient',
        qty: l.qty,
        unit: l.unit || ingById.get(String(l.ingredientId))?.unit || '',
        variants: l.variants || null,
        when: normaliseWhen(l.when),
      })),
    });
  } catch (err) { next(err); }
}
