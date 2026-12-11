/**
 * Unified inventory endpoint (Phase D).
 *
 * One request returns everything owners need to render the new page:
 *   - Every active ingredient with par + brain suggestion
 *   - Today's DailyStock entry (openingStock / systemExpected / variance / ...)
 *   - Linked dishes per ingredient (from Recipe) with maxServable
 *   - Optional brain `expectedStockNow` (Growth+ only)
 *   - A summary block for the header (belowPar / expiring / dishesAffected)
 *
 * Legacy only; v2 outlets are refused (Slice 8a). Deleted in Slice 8b. It reads the
 * LEGACY `Ingredient` and `Recipe` collections.
 * Slice 2 made it share `servableAnyVariantDetail` with the deduction engine, which
 * removed one divergence (the page used to quote one line's ratio with no unit
 * conversion) but not the other: on a cut-over outlet the page and the engine now
 * share a *function* and answer from *different stores*, so the row prints what
 * legacy thinks while the menu shows what v2 thinks. It is the read half of the
 * cutover precondition recorded in the Slice 2 plan ("stock must be able to go IN");
 * both halves have to move together or the page simply disagrees in a new way.
 */

import Ingredient from '../models/Ingredient.js';
import Recipe from '../models/Recipe.js';
import DailyStock from '../models/DailyStock.js';
import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';
import { brain } from '../services/brainClient.js';
import { hasPlanFeature } from '../config/plans.js';
import { servableAnyVariantDetail } from '../services/v2/servable.js';
import { isInventoryV2 } from '../services/v2/inventoryFlag.js';

function startOfDay(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}
function endOfDay(date) {
  const d = new Date(date);
  d.setHours(23, 59, 59, 999);
  return d;
}
function daysUntil(iso) {
  if (!iso) return Infinity;
  const ms = new Date(iso).getTime() - Date.now();
  return Math.floor(ms / 86_400_000);
}

function assertAccess(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user?.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

export async function getUnifiedInventory(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    if (await isInventoryV2(restaurantId)) {
      return res.status(409).json({ error: 'This outlet is on the new inventory. Use All stock.' });
    }
    const date = req.query.date ? new Date(req.query.date) : new Date();
    if (Number.isNaN(date.getTime())) {
      return res.status(400).json({ error: 'Invalid date' });
    }
    const dayStart = startOfDay(date);
    const dayEnd = endOfDay(date);

    const [ingredients, recipes, dailyStockDoc, restaurant] = await Promise.all([
      Ingredient.find({ restaurantId, isActive: { $ne: false } })
        .select('name unit category currentStock minimumStock suggestedMinimumStock suggestedMinimumStockAt suggestedMinimumStockBasis costPerUnit expiryDate')
        .lean(),
      Recipe.find({ restaurantId })
        .select('menuItemId ingredients')
        .lean(),
      DailyStock.findOne({ restaurantId, date: { $gte: dayStart, $lte: dayEnd } }).lean(),
      Restaurant.findById(restaurantId).select('plan flags').lean(),
    ]);

    const menuItemIds = [...new Set(recipes.map((r) => String(r.menuItemId)))];
    const menuItems = menuItemIds.length
      ? await MenuItem.find({ _id: { $in: menuItemIds }, restaurantId })
          .select('name isAvailable availabilityMode')
          .lean()
      : [];
    const miMap = Object.fromEntries(menuItems.map((m) => [String(m._id), m]));

    const ingToRecipes = new Map();
    for (const r of recipes) {
      const mi = miMap[String(r.menuItemId)];
      if (!mi) continue;
      for (const ri of r.ingredients || []) {
        const key = String(ri.ingredientId);
        if (!ingToRecipes.has(key)) ingToRecipes.set(key, []);
        ingToRecipes.get(key).push({ recipe: r, menuItem: mi });
      }
    }

    let brainMap = {};
    const brainEnabled = !!(restaurant && hasPlanFeature(restaurant, 'brainExpectedStock'));
    if (brainEnabled && ingredients.length) {
      try {
        const ids = ingredients.slice(0, 200).map((i) => String(i._id)).join(',');
        const data = await brain.expectedStock(restaurantId, ids);
        if (data?.items?.length) {
          brainMap = Object.fromEntries(data.items.map((it) => [String(it.ingredient_id), it]));
        }
      } catch (_e) { /* brain offline is non-fatal */ }
    }

    const dsMap = {};
    if (dailyStockDoc) {
      for (const e of dailyStockDoc.entries || []) {
        dsMap[String(e.ingredientId)] = e;
      }
    }

    // One shared view of stock for the servable calculation. Only active
    // ingredients are loaded above, so a recipe line pointing at anything absent
    // here is deactivated or deleted — and leaving it out of the map is exactly
    // how servableFromLines (and the deduction engine) read "cannot serve".
    const ingById = new Map(ingredients.map((i) => [
      String(i._id), { stock: i.currentStock || 0, unit: i.unit, isActive: true },
    ]));

    // A recipe shows up once per ingredient it uses, so memoise per dish.
    // (Recipe has a unique index on restaurantId + menuItemId.)
    const servableCache = new Map();
    const servableForRecipe = (recipe) => {
      const key = String(recipe.menuItemId);
      if (servableCache.has(key)) return servableCache.get(key);
      // Shared with the deduction engine. The previous inline version used the
      // raw line quantity with no unit conversion, so a 200g line against a kg
      // ingredient read 1000x too low and the page contradicted what the engine
      // would actually do. It also quoted one line's ratio rather than the
      // recipe's real limit.
      const lines = (recipe.ingredients || []).map((x) => ({
        ingredientId: x.ingredientId,
        qty: x.quantity,
        unit: x.unit,
        variants: (x.variantQuantities || []).map((v) => ({
          key: v.variantKey, label: v.variantLabel, qty: v.quantity,
        })),
      }));
      // The page has no variant context and one column to fill, so it asks the
      // dish-level question: how many can I still serve, in whatever size is still
      // cookable. Quoting the base quantity — what this did — contradicted the
      // menu flag the engine sets, which keeps a dish on sale while ANY size is
      // makeable: an 80 g-of-rice Biryani printed "0 portions" on a row the menu
      // still showed as available, and nothing on the screen said which was right.
      // Same function, same fold, so the two now agree by construction: this
      // number is > 0 exactly when the engine leaves the dish on the menu.
      //
      // The fold changes what the number MEANS, though — best size still cookable
      // is an upper bound, where the base quantity erred low — so send the size it
      // is about alongside it. A "3" on a Biryani that sells mostly Full is two
      // Fulls and a Half, and the operator has to be able to see that.
      const { portions, variant } = servableAnyVariantDetail(lines, ingById);
      const value = Number.isFinite(portions)
        ? {
          maxServable: portions,
          maxServableVariant: variant?.variantLabel || variant?.variantKey || null,
        }
        : { maxServable: null, maxServableVariant: null };
      servableCache.set(key, value);
      return value;
    };

    const out = ingredients.map((i) => {
      const perUnitRecipes = ingToRecipes.get(String(i._id)) || [];
      const linked = perUnitRecipes.map(({ recipe, menuItem }) => {
        const { maxServable, maxServableVariant } = servableForRecipe(recipe);
        return {
          menuItemId: String(menuItem._id),
          name: menuItem.name,
          isAvailable: menuItem.isAvailable,
          availabilityMode: menuItem.availabilityMode,
          maxServable,
          // Which size `maxServable` counts, or null on a dish that has no sizes.
          maxServableVariant,
        };
      });
      const ds = dsMap[String(i._id)];
      const brainHit = brainMap[String(i._id)];
      return {
        _id: String(i._id),
        name: i.name,
        unit: i.unit,
        category: i.category,
        currentStock: i.currentStock || 0,
        minimumStock: i.minimumStock || 0,
        suggestedMinimumStock: i.suggestedMinimumStock ?? null,
        suggestedMinimumStockAt: i.suggestedMinimumStockAt ?? null,
        suggestedMinimumStockBasis: i.suggestedMinimumStockBasis ?? null,
        costPerUnit: i.costPerUnit || 0,
        expiryDate: i.expiryDate || null,
        expectedStockNow: brainHit?.expected_stock_now ?? null,
        expectedConfidence: brainHit?.confidence ?? null,
        likelyVariance: brainHit?.likely_variance ?? null,
        dailyRegister: ds ? {
          openingStock: ds.openingStock,
          systemExpected: ds.systemExpected,
          closingStock: ds.closingStock,
          variance: ds.variance,
          varianceReason: ds.varianceReason,
          varianceNote: ds.varianceNote,
        } : null,
        linkedDishes: linked,
      };
    });

    const summary = {
      totalIngredients: out.length,
      belowPar: out.filter((o) => o.minimumStock > 0 && o.currentStock < o.minimumStock).length,
      expiring: out.filter((o) => o.expiryDate && daysUntil(o.expiryDate) <= 3).length,
      dishesAffected: [...new Set(
        out.flatMap((o) => o.linkedDishes.filter((d) => !d.isAvailable).map((d) => d.menuItemId))
      )].length,
      brainEnabled,
      dailyStockStatus: dailyStockDoc?.status || null,
    };

    res.json({
      date: date.toISOString().slice(0, 10),
      ingredients: out,
      summary,
    });
  } catch (err) {
    next(err);
  }
}
