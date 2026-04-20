/**
 * Unified inventory endpoint (Phase D).
 *
 * One request returns everything owners need to render the new page:
 *   - Every active ingredient with par + brain suggestion
 *   - Today's DailyStock entry (openingStock / systemExpected / variance / ...)
 *   - Linked dishes per ingredient (from Recipe) with maxServable
 *   - Optional brain `expectedStockNow` (Growth+ only)
 *   - A summary block for the header (belowPar / expiring / dishesAffected)
 */

import Ingredient from '../models/Ingredient.js';
import Recipe from '../models/Recipe.js';
import DailyStock from '../models/DailyStock.js';
import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';
import { brain } from '../services/brainClient.js';
import { hasPlanFeature } from '../config/plans.js';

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

    const out = ingredients.map((i) => {
      const perUnitRecipes = ingToRecipes.get(String(i._id)) || [];
      const linked = perUnitRecipes.map(({ recipe, menuItem }) => {
        const perUnit = (recipe.ingredients || [])
          .find((x) => String(x.ingredientId) === String(i._id))?.quantity || 0;
        const maxServable = perUnit > 0 ? Math.floor((i.currentStock || 0) / perUnit) : null;
        return {
          menuItemId: String(menuItem._id),
          name: menuItem.name,
          isAvailable: menuItem.isAvailable,
          availabilityMode: menuItem.availabilityMode,
          maxServable,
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
