import Recipe from '../models/Recipe.js';
import Ingredient from '../models/Ingredient.js';

/**
 * Deduct ingredient stock based on recipe definitions when an order is placed.
 * If a menu item has a linked recipe, deduct each ingredient by (quantity * orderQty / yield).
 * Gracefully skips items without recipes.
 */
export async function deductRecipeStock(orderItems, restaurantId) {
  try {
    const menuItemIds = orderItems.map((i) => i.menuItemId);
    const recipes = await Recipe.find({ restaurantId, menuItemId: { $in: menuItemIds } }).lean();
    if (!recipes.length) return;

    const recipeMap = {};
    for (const r of recipes) {
      recipeMap[r.menuItemId.toString()] = r;
    }

    const bulkOps = [];
    for (const orderItem of orderItems) {
      const recipe = recipeMap[orderItem.menuItemId.toString()];
      if (!recipe || !recipe.ingredients?.length) continue;

      const qty = orderItem.quantity || 1;
      const yieldVal = recipe.yield || 1;

      for (const ri of recipe.ingredients) {
        const deduction = (ri.quantity * qty) / yieldVal;
        bulkOps.push({
          updateOne: {
            filter: { _id: ri.ingredientId, restaurantId },
            update: { $inc: { currentStock: -deduction } },
          },
        });
      }
    }

    if (bulkOps.length > 0) {
      await Ingredient.bulkWrite(bulkOps, { ordered: false });
    }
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
