import mongoose from 'mongoose';
import Recipe from '../models/Recipe.js';
import Preparation from '../models/Preparation.js';
import MenuItem from '../models/MenuItem.js';
import Ingredient from '../models/Ingredient.js';
import StockLog from '../models/StockLog.js';

async function insertStockLogs(docs) {
  if (!docs?.length) return;
  try {
    await StockLog.insertMany(docs);
  } catch (e) {
    console.error('[inventory] insertStockLogs', e.message);
  }
}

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

    for (const orderItem of orderItems) {
      const qty = orderItem.quantity || 1;
      const componentIds = collectIds(orderItem);
      for (const mid of componentIds) {
        const recipe = recipeMap[mid];
        if (!recipe?.ingredients?.length) continue;
        const yieldVal = recipe.yield || 1;
        for (const ri of recipe.ingredients) {
          const deduction = (ri.quantity * qty) / yieldVal;
          const id = ri.ingredientId.toString();
          recipeInc.set(id, (recipeInc.get(id) || 0) + deduction);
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
      const orderItemsWithMenuId = orderItems.filter((oi) => oi.menuItemId);
      for (const oi of orderItemsWithMenuId) {
        const mi = menuMap[oi.menuItemId?.toString?.() || String(oi.menuItemId)];
        if (!mi?.modifierGroups?.length || !oi.selectedModifiers?.length) continue;
        for (const sm of oi.selectedModifiers) {
          const grp = mi.modifierGroups.find((g) => g.id === sm.modifierGroupId);
          const opt = grp?.options?.find((o) => o.id === sm.optionId);
          if (opt?.preparationId) prepIdSet.add(String(opt.preparationId));
        }
      }

      const prepDocs = prepIdSet.size
        ? await Preparation.find({ _id: { $in: [...prepIdSet] }, restaurantId, isActive: true }).lean()
        : [];
      const prepMap = Object.fromEntries(prepDocs.map((p) => [p._id.toString(), p]));

      for (const orderItem of orderItems) {
        const mi = menuMap[orderItem.menuItemId?.toString?.() || String(orderItem.menuItemId)];
        if (!mi?.modifierGroups?.length || !orderItem.selectedModifiers?.length) continue;
        const qty = orderItem.quantity || 1;
        for (const sm of orderItem.selectedModifiers) {
          const grp = mi.modifierGroups.find((g) => g.id === sm.modifierGroupId);
          const opt = grp?.options?.find((o) => o.id === sm.optionId);
          if (!opt?.preparationId) continue;
          const prep = prepMap[String(opt.preparationId)];
          if (!prep?.ingredients?.length) continue;
          const y = prep.yield || 1;
          for (const ri of prep.ingredients) {
            const deduction = (ri.quantity * qty) / y;
            const id = ri.ingredientId.toString();
            prepInc.set(id, (prepInc.get(id) || 0) + deduction);
          }
        }
      }
    }

    const incMap = new Map();
    for (const [id, v] of recipeInc) incMap.set(id, (incMap.get(id) || 0) + v);
    for (const [id, v] of prepInc) incMap.set(id, (incMap.get(id) || 0) + v);

    if (incMap.size === 0) return;

    const bulkOps = [...incMap.entries()].map(([id, total]) => ({
      updateOne: {
        filter: { _id: id, restaurantId },
        update: { $inc: { currentStock: -total } },
      },
    }));
    await Ingredient.bulkWrite(bulkOps, { ordered: false });

    if (!orderId) return;
    const rid = mongoose.Types.ObjectId.isValid(restaurantId)
      ? new mongoose.Types.ObjectId(restaurantId)
      : restaurantId;
    const oid = orderId;
    const uid = performedBy && mongoose.Types.ObjectId.isValid(performedBy) ? performedBy : undefined;
    const logs = [];
    for (const [idStr, amt] of recipeInc) {
      if (amt <= 0) continue;
      logs.push({
        restaurantId: rid,
        ingredientId: new mongoose.Types.ObjectId(idStr),
        type: 'consumption',
        quantity: -amt,
        referenceType: 'order',
        referenceId: oid,
        performedBy: uid,
      });
    }
    for (const [idStr, amt] of prepInc) {
      if (amt <= 0) continue;
      logs.push({
        restaurantId: rid,
        ingredientId: new mongoose.Types.ObjectId(idStr),
        type: 'production',
        quantity: -amt,
        referenceType: 'order',
        referenceId: oid,
        performedBy: uid,
      });
    }
    await insertStockLogs(logs);
  } catch (err) {
    console.error('[inventory] deductRecipeStock error:', err.message);
  }
}

/**
 * Recalculate recipe cost based on current ingredient costPerUnit values.
 */
export async function recalcRecipeCost(recipeId, restaurantId) {
  try {
    const recipe = await Recipe.findOne({ _id: recipeId, restaurantId });
    if (!recipe) return null;

    const ingIds = recipe.ingredients.map((i) => i.ingredientId);
    const ingredients = await Ingredient.find({ _id: { $in: ingIds }, restaurantId }).lean();
    const costMap = {};
    for (const ing of ingredients) {
      costMap[ing._id.toString()] = ing.costPerUnit || 0;
    }

    let cost = 0;
    for (const ri of recipe.ingredients) {
      cost += (costMap[ri.ingredientId.toString()] || 0) * ri.quantity;
    }

    recipe.calculatedCost = cost / (recipe.yield || 1);
    recipe.lastCostCalculatedAt = new Date();
    await recipe.save();
    return recipe;
  } catch (err) {
    console.error('[inventory] recalcRecipeCost error:', err.message);
    return null;
  }
}
