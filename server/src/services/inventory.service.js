import Recipe from '../models/Recipe.js';
import Preparation from '../models/Preparation.js';
import MenuItem from '../models/MenuItem.js';
import Ingredient from '../models/Ingredient.js';
import { updateIngredientStock } from './stockMutator.service.js';
import { resolveOptionStockLink } from '../utils/variantModifiers.js';
import { toBaseQuantity } from '../utils/unitConvert.js';
import { resolveLineQuantity } from '../utils/resolveLineQuantity.js';
import { resolveStockLinkPieces } from '../utils/resolveStockLinkPieces.js';

/**
 * Deduct ingredient stock from recipes and from preparation-linked modifier options when an order is placed.
 * Aggregates deductions per ingredient before bulkWrite. Optional StockLog rows when orderId is passed.
 */
export async function deductRecipeStock(orderItems, restaurantId, options = {}) {
  try {
    const { orderId, performedBy } = options;
    const recipeInc = new Map();
    const prepInc = new Map();
    const collectIds = (oi) => {
      const ids = [];
      if (oi.menuItemId) ids.push(oi.menuItemId.toString());
      for (const s of oi.comboSelections || []) {
        if (s.menuItemId) ids.push(s.menuItemId.toString());
      }
      return ids;
    };
    const menuItemIds = [...new Set(orderItems.flatMap(collectIds))];
    if (!menuItemIds.length) return;

    const recipes = await Recipe.find({ restaurantId, menuItemId: { $in: menuItemIds } }).lean();
    const recipeMap = {};
    for (const r of recipes) {
      recipeMap[r.menuItemId.toString()] = r;
    }

    // Build ingredient-unit map for unit conversion (entry unit → base unit).
    const allRecipeIngIds = [...new Set(
      Object.values(recipeMap).flatMap((r) => (r.ingredients || []).map((ri) => ri.ingredientId.toString())),
    )];
    const ingUnitDocs = allRecipeIngIds.length
      ? await Ingredient.find({ _id: { $in: allRecipeIngIds }, restaurantId }).select('_id unit').lean()
      : [];
    const recipeIngUnitById = Object.fromEntries(ingUnitDocs.map((i) => [i._id.toString(), i.unit]));

    for (const orderItem of orderItems) {
      const qty = orderItem.quantity || 1;
      const orderVariant = { variantKey: orderItem.variantKey, variantLabel: orderItem.variantLabel };
      const componentIds = collectIds(orderItem);
      for (const mid of componentIds) {
        const recipe = recipeMap[mid];
        if (!recipe?.ingredients?.length) continue;
        const yieldVal = recipe.yield || 1;
        for (const ri of recipe.ingredients) {
          const id = ri.ingredientId.toString();
          const rawQty = resolveLineQuantity(ri, orderVariant);
          const baseQty = toBaseQuantity(rawQty, ri.unit, recipeIngUnitById[id]);
          const deduction = (baseQty * qty) / yieldVal;
          recipeInc.set(id, (recipeInc.get(id) || 0) + deduction);
        }
      }
    }

    // --- stockLink deduction ---
    // For items that ARE an ingredient (beverage/pc) and have a stockLink but no recipe,
    // deduct directly into recipeInc (the same aggregated delta map).
    {
      const slDocs = await MenuItem.find(
        { _id: { $in: menuItemIds }, restaurantId, 'stockLink.ingredientId': { $exists: true } },
      ).select('_id stockLink').lean();
      const stockLinkMap = new Map(slDocs.map((m) => [m._id.toString(), m.stockLink]));

      if (stockLinkMap.size > 0) {
        const linkedIngIds = [...new Set([...stockLinkMap.values()].map((sl) => sl.ingredientId.toString()))];
        const linkedIngDocs = linkedIngIds.length
          ? await Ingredient.find({ _id: { $in: linkedIngIds }, restaurantId }).select('_id unit').lean()
          : [];
        const linkedIngUnitById = Object.fromEntries(linkedIngDocs.map((i) => [i._id.toString(), i.unit]));

        for (const orderItem of orderItems) {
          const qty = orderItem.quantity || 1;
          const orderVariant = { variantKey: orderItem.variantKey, variantLabel: orderItem.variantLabel };
          const componentIds = collectIds(orderItem);
          for (const mid of componentIds) {
            if (recipeMap[mid]?.ingredients?.length) continue; // skip stockLink only when the recipe actually deducts (has ingredient lines)
            const sl = stockLinkMap.get(mid);
            if (!sl?.ingredientId) continue;
            const slIngId = sl.ingredientId.toString();
            const ingUnit = linkedIngUnitById[slIngId];
            const perSale = resolveStockLinkPieces(sl, ingUnit, orderVariant);
            const deduction = perSale * qty;
            if (deduction > 0) recipeInc.set(slIngId, (recipeInc.get(slIngId) || 0) + deduction);
          }
        }
      }
    }

    const hasMods = orderItems.some((oi) => Array.isArray(oi.selectedModifiers) && oi.selectedModifiers.length > 0);
    if (hasMods) {
      const menuItems = await MenuItem.find({ _id: { $in: menuItemIds }, restaurantId }).lean();
      const menuMap = {};
      for (const m of menuItems) {
        menuMap[m._id.toString()] = m;
      }

      const prepIdSet = new Set();
      const addonIngIdSet = new Set();
      const orderItemsWithMenuId = orderItems.filter((oi) => oi.menuItemId);
      for (const oi of orderItemsWithMenuId) {
        const mi = menuMap[oi.menuItemId?.toString?.() || String(oi.menuItemId)];
        if (!mi?.modifierGroups?.length || !oi.selectedModifiers?.length) continue;
        for (const sm of oi.selectedModifiers) {
          const grp = mi.modifierGroups.find((g) => g.id === sm.modifierGroupId);
          const opt = grp?.options?.find((o) => o.id === sm.optionId);
          if (opt?.preparationId) prepIdSet.add(String(opt.preparationId));
          // Size-resolved (#11): a Large cup draws the Large packet, so it is
          // that ingredient's unit we need for conversion, not the generic one.
          const link = resolveOptionStockLink(opt, oi.variantKey);
          if (link?.ingredientId) addonIngIdSet.add(String(link.ingredientId));
        }
      }

      const prepDocs = prepIdSet.size
        ? await Preparation.find({ _id: { $in: [...prepIdSet] }, restaurantId, isActive: true }).lean()
        : [];
      const prepMap = Object.fromEntries(prepDocs.map((p) => [p._id.toString(), p]));

      // Build prep ingredient unit map for unit conversion.
      const allPrepIngIds = [...new Set([
        ...Object.values(prepMap).flatMap((p) => (p.ingredients || []).map((ri) => ri.ingredientId.toString())),
        ...addonIngIdSet,
      ])];
      const prepIngUnitDocs = allPrepIngIds.length
        ? await Ingredient.find({ _id: { $in: allPrepIngIds }, restaurantId }).select('_id unit').lean()
        : [];
      const prepIngUnitById = Object.fromEntries(prepIngUnitDocs.map((i) => [i._id.toString(), i.unit]));

      for (const orderItem of orderItems) {
        const mi = menuMap[orderItem.menuItemId?.toString?.() || String(orderItem.menuItemId)];
        if (!mi?.modifierGroups?.length || !orderItem.selectedModifiers?.length) continue;
        const qty = orderItem.quantity || 1;
        for (const sm of orderItem.selectedModifiers) {
          const grp = mi.modifierGroups.find((g) => g.id === sm.modifierGroupId);
          const opt = grp?.options?.find((o) => o.id === sm.optionId);
          if (!opt) continue;
          // Preparation-linked add-on (a made sub-recipe with its own BOM).
          const prep = opt.preparationId ? prepMap[String(opt.preparationId)] : null;
          if (prep?.ingredients?.length) {
            const y = prep.yield || 1;
            for (const ri of prep.ingredients) {
              const id = ri.ingredientId.toString();
              const rawQty = resolveLineQuantity(ri, {});
              const baseQty = toBaseQuantity(rawQty, ri.unit, prepIngUnitById[id]);
              prepInc.set(id, (prepInc.get(id) || 0) + (baseQty * qty) / y);
            }
          }
          // Direct ingredient-linked add-on (Extra Cheese -> 30g Cheese), independent of the recipe.
          // Draw the packet for the size actually ordered (#11).
          const link = resolveOptionStockLink(opt, orderItem.variantKey);
          if (link?.ingredientId) {
            const id = String(link.ingredientId);
            const baseQty = toBaseQuantity(link.quantity, link.unit, prepIngUnitById[id]);
            const d = baseQty * qty;
            if (d > 0) prepInc.set(id, (prepInc.get(id) || 0) + d);
          }
        }
      }
    }

    if (recipeInc.size === 0 && prepInc.size === 0) return;

    const recipeUpdates = [...recipeInc.entries()]
      .filter(([, v]) => v > 0)
      .map(([id, v]) => ({ ingredientId: id, delta: -v }));
    const prepUpdates = [...prepInc.entries()]
      .filter(([, v]) => v > 0)
      .map(([id, v]) => ({ ingredientId: id, delta: -v }));

    if (recipeUpdates.length) {
      await updateIngredientStock(restaurantId, recipeUpdates, {
        source: 'order',
        referenceType: 'order',
        referenceId: orderId,
        performedBy,
      });
    }
    if (prepUpdates.length) {
      await updateIngredientStock(restaurantId, prepUpdates, {
        source: 'preparation',
        referenceType: 'order',
        referenceId: orderId,
        performedBy,
      });
    }
  } catch (err) {
    console.error('[inventory] deductRecipeStock error:', err.message);
  }
}

/**
 * Reverse a previous recipe deduction when an order is cancelled.
 * Mirrors deductRecipeStock exactly but applies positive deltas (stock returned).
 * All writes go through updateIngredientStock — never direct $inc/$set on currentStock.
 *
 * @param {Array} orderItems - same shape as passed to deductRecipeStock
 * @param {string|ObjectId} restaurantId
 * @param {{ orderId?: string|ObjectId, performedBy?: string|ObjectId }} options
 */
export async function restoreRecipeStock(orderItems, restaurantId, options = {}) {
  try {
    const { orderId, performedBy } = options;
    const recipeInc = new Map();
    const prepInc = new Map();
    const collectIds = (oi) => {
      const ids = [];
      if (oi.menuItemId) ids.push(oi.menuItemId.toString());
      for (const s of oi.comboSelections || []) {
        if (s.menuItemId) ids.push(s.menuItemId.toString());
      }
      return ids;
    };
    const menuItemIds = [...new Set(orderItems.flatMap(collectIds))];
    if (!menuItemIds.length) return;

    const recipes = await Recipe.find({ restaurantId, menuItemId: { $in: menuItemIds } }).lean();
    const recipeMap = {};
    for (const r of recipes) {
      recipeMap[r.menuItemId.toString()] = r;
    }

    // Build ingredient-unit map for unit conversion.
    const allRecipeIngIds = [...new Set(
      Object.values(recipeMap).flatMap((r) => (r.ingredients || []).map((ri) => ri.ingredientId.toString())),
    )];
    const ingUnitDocs = allRecipeIngIds.length
      ? await Ingredient.find({ _id: { $in: allRecipeIngIds }, restaurantId }).select('_id unit').lean()
      : [];
    const recipeIngUnitById = Object.fromEntries(ingUnitDocs.map((i) => [i._id.toString(), i.unit]));

    for (const orderItem of orderItems) {
      const qty = orderItem.quantity || 1;
      const orderVariant = { variantKey: orderItem.variantKey, variantLabel: orderItem.variantLabel };
      const componentIds = collectIds(orderItem);
      for (const mid of componentIds) {
        const recipe = recipeMap[mid];
        if (!recipe?.ingredients?.length) continue;
        const yieldVal = recipe.yield || 1;
        for (const ri of recipe.ingredients) {
          const id = ri.ingredientId.toString();
          const rawQty = resolveLineQuantity(ri, orderVariant);
          const baseQty = toBaseQuantity(rawQty, ri.unit, recipeIngUnitById[id]);
          const restoration = (baseQty * qty) / yieldVal;
          recipeInc.set(id, (recipeInc.get(id) || 0) + restoration);
        }
      }
    }

    // --- stockLink restoration (symmetric to deductRecipeStock) ---
    {
      const slDocs = await MenuItem.find(
        { _id: { $in: menuItemIds }, restaurantId, 'stockLink.ingredientId': { $exists: true } },
      ).select('_id stockLink').lean();
      const stockLinkMap = new Map(slDocs.map((m) => [m._id.toString(), m.stockLink]));

      if (stockLinkMap.size > 0) {
        const linkedIngIds = [...new Set([...stockLinkMap.values()].map((sl) => sl.ingredientId.toString()))];
        const linkedIngDocs = linkedIngIds.length
          ? await Ingredient.find({ _id: { $in: linkedIngIds }, restaurantId }).select('_id unit').lean()
          : [];
        const linkedIngUnitById = Object.fromEntries(linkedIngDocs.map((i) => [i._id.toString(), i.unit]));

        for (const orderItem of orderItems) {
          const qty = orderItem.quantity || 1;
          const orderVariant = { variantKey: orderItem.variantKey, variantLabel: orderItem.variantLabel };
          const componentIds = collectIds(orderItem);
          for (const mid of componentIds) {
            if (recipeMap[mid]?.ingredients?.length) continue; // skip stockLink only when the recipe actually deducts (has ingredient lines)
            const sl = stockLinkMap.get(mid);
            if (!sl?.ingredientId) continue;
            const slIngId = sl.ingredientId.toString();
            const ingUnit = linkedIngUnitById[slIngId];
            const perSale = resolveStockLinkPieces(sl, ingUnit, orderVariant);
            const restoration = perSale * qty;
            if (restoration > 0) recipeInc.set(slIngId, (recipeInc.get(slIngId) || 0) + restoration);
          }
        }
      }
    }

    const hasMods = orderItems.some((oi) => Array.isArray(oi.selectedModifiers) && oi.selectedModifiers.length > 0);
    if (hasMods) {
      const menuItems = await MenuItem.find({ _id: { $in: menuItemIds }, restaurantId }).lean();
      const menuMap = {};
      for (const m of menuItems) {
        menuMap[m._id.toString()] = m;
      }

      const prepIdSet = new Set();
      const addonIngIdSet = new Set();
      const orderItemsWithMenuId = orderItems.filter((oi) => oi.menuItemId);
      for (const oi of orderItemsWithMenuId) {
        const mi = menuMap[oi.menuItemId?.toString?.() || String(oi.menuItemId)];
        if (!mi?.modifierGroups?.length || !oi.selectedModifiers?.length) continue;
        for (const sm of oi.selectedModifiers) {
          const grp = mi.modifierGroups.find((g) => g.id === sm.modifierGroupId);
          const opt = grp?.options?.find((o) => o.id === sm.optionId);
          if (opt?.preparationId) prepIdSet.add(String(opt.preparationId));
          // Size-resolved (#11): a Large cup draws the Large packet, so it is
          // that ingredient's unit we need for conversion, not the generic one.
          const link = resolveOptionStockLink(opt, oi.variantKey);
          if (link?.ingredientId) addonIngIdSet.add(String(link.ingredientId));
        }
      }

      const prepDocs = prepIdSet.size
        ? await Preparation.find({ _id: { $in: [...prepIdSet] }, restaurantId, isActive: true }).lean()
        : [];
      const prepMap = Object.fromEntries(prepDocs.map((p) => [p._id.toString(), p]));

      // Build prep ingredient unit map for unit conversion.
      const allPrepIngIds = [...new Set([
        ...Object.values(prepMap).flatMap((p) => (p.ingredients || []).map((ri) => ri.ingredientId.toString())),
        ...addonIngIdSet,
      ])];
      const prepIngUnitDocs = allPrepIngIds.length
        ? await Ingredient.find({ _id: { $in: allPrepIngIds }, restaurantId }).select('_id unit').lean()
        : [];
      const prepIngUnitById = Object.fromEntries(prepIngUnitDocs.map((i) => [i._id.toString(), i.unit]));

      for (const orderItem of orderItems) {
        const mi = menuMap[orderItem.menuItemId?.toString?.() || String(orderItem.menuItemId)];
        if (!mi?.modifierGroups?.length || !orderItem.selectedModifiers?.length) continue;
        const qty = orderItem.quantity || 1;
        for (const sm of orderItem.selectedModifiers) {
          const grp = mi.modifierGroups.find((g) => g.id === sm.modifierGroupId);
          const opt = grp?.options?.find((o) => o.id === sm.optionId);
          if (!opt) continue;
          const prep = opt.preparationId ? prepMap[String(opt.preparationId)] : null;
          if (prep?.ingredients?.length) {
            const y = prep.yield || 1;
            for (const ri of prep.ingredients) {
              const id = ri.ingredientId.toString();
              const rawQty = resolveLineQuantity(ri, {});
              const baseQty = toBaseQuantity(rawQty, ri.unit, prepIngUnitById[id]);
              prepInc.set(id, (prepInc.get(id) || 0) + (baseQty * qty) / y);
            }
          }
          // Draw the packet for the size actually ordered (#11).
          const link = resolveOptionStockLink(opt, orderItem.variantKey);
          if (link?.ingredientId) {
            const id = String(link.ingredientId);
            const baseQty = toBaseQuantity(link.quantity, link.unit, prepIngUnitById[id]);
            const r = baseQty * qty;
            if (r > 0) prepInc.set(id, (prepInc.get(id) || 0) + r);
          }
        }
      }
    }

    if (recipeInc.size === 0 && prepInc.size === 0) return;

    const recipeUpdates = [...recipeInc.entries()]
      .filter(([, v]) => v > 0)
      .map(([id, v]) => ({ ingredientId: id, delta: +v }));
    const prepUpdates = [...prepInc.entries()]
      .filter(([, v]) => v > 0)
      .map(([id, v]) => ({ ingredientId: id, delta: +v }));

    if (recipeUpdates.length) {
      await updateIngredientStock(restaurantId, recipeUpdates, {
        source: 'manual',
        referenceType: 'order_cancel',
        referenceId: orderId,
        performedBy,
      });
    }
    if (prepUpdates.length) {
      await updateIngredientStock(restaurantId, prepUpdates, {
        source: 'manual',
        referenceType: 'order_cancel',
        referenceId: orderId,
        performedBy,
      });
    }
  } catch (err) {
    console.error('[inventory] restoreRecipeStock error:', err.message);
  }
}

/**
 * Compute the ingredient cost for a stockLink item at a given variant.
 * Returns 0 if no costPerUnit or the ingredient is missing.
 *
 * Usage: `computeStockLinkCost(menuItem.stockLink, ingredient, orderVariant)`
 *
 * @param {{ quantityPerSale: number, unit?: string, variantQuantities?: Array }} stockLink
 * @param {{ unit: string, costPerUnit: number }} ingredient
 * @param {{ variantKey?: string, variantLabel?: string }} [orderVariant]
 * @returns {number}
 */
export function computeStockLinkCost(stockLink, ingredient, orderVariant = {}) {
  if (!stockLink?.ingredientId || !ingredient) return 0;
  const slLine = {
    quantity: stockLink.quantityPerSale ?? 1,
    unit: stockLink.unit,
    variantQuantities: stockLink.variantQuantities,
  };
  const rawQty = resolveLineQuantity(slLine, orderVariant);
  const baseQty = toBaseQuantity(rawQty, stockLink.unit, ingredient.unit);
  return baseQty * (ingredient.costPerUnit || 0);
}

