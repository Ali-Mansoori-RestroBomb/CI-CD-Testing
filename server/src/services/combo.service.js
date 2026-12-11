import MenuItem from '../models/MenuItem.js';
import ComboTemplate from '../models/ComboTemplate.js';

/**
 * Calculate savings for a fixed combo vs buying items individually.
 * @param {Number} comboPrice - the combo's price
 * @param {Array} comboItemDocs - populated MenuItem docs with price field
 * @returns {Number} savings amount (sum of individual prices - comboPrice)
 */
export function calculateComboSavings(comboPrice, comboItemDocs) {
  const individualTotal = comboItemDocs.reduce((sum, item) => {
    const qty = item._comboQty || 1;
    return sum + (item.price * qty);
  }, 0);
  return Math.max(0, individualTotal - comboPrice);
}

/**
 * Validate that all combo item references point to active menu items in the same restaurant.
 * @returns {{ valid: boolean, error?: string, items?: Array }} 
 */
export async function validateComboItems(restaurantId, comboItems) {
  if (!Array.isArray(comboItems) || comboItems.length === 0) {
    return { valid: false, error: 'Combo must include at least one item' };
  }

  const menuItemIds = comboItems.map((ci) => ci.menuItemId);
  const items = await MenuItem.find({
    _id: { $in: menuItemIds },
    restaurantId,
    isAvailable: true,
  }).lean();

  if (items.length !== menuItemIds.length) {
    const foundIds = new Set(items.map((i) => i._id.toString()));
    const missing = menuItemIds.filter((id) => !foundIds.has(id.toString()));
    return { valid: false, error: `Menu items not found or inactive: ${missing.join(', ')}` };
  }

  const enriched = items.map((item) => {
    const ci = comboItems.find((c) => c.menuItemId.toString() === item._id.toString());
    return { ...item, _comboQty: ci?.quantity || 1 };
  });

  return { valid: true, items: enriched };
}

/**
 * Validate combo template steps: each step's category must have active menu items.
 */
export async function validateComboTemplate(restaurantId, steps) {
  if (!Array.isArray(steps) || steps.length === 0) {
    return { valid: false, error: 'Combo template must have at least one step' };
  }
  if (steps.length > 5) {
    return { valid: false, error: 'Combo template cannot exceed 5 steps' };
  }

  const categories = await MenuItem.distinct('category', { restaurantId, isAvailable: true });
  const catSet = new Set(categories);

  for (const step of steps) {
    if (!step.label || !step.category) {
      return { valid: false, error: 'Each step must have a label and category' };
    }
    if (!catSet.has(step.category)) {
      return { valid: false, error: `Category "${step.category}" has no active items` };
    }
  }

  return { valid: true };
}

/**
 * Sum of cheapest eligible prices per template step (for deal validation).
 */
export async function getCheapestSumForTemplateSteps(restaurantId, steps) {
  let cheapestTotal = 0;
  for (const step of steps) {
    const picks = Math.max(1, Math.min(5, Number(step.maxPicks) || 1));
    const items = await MenuItem.find({
      restaurantId,
      category: step.category,
      isAvailable: true,
    })
      .sort({ price: 1 })
      .limit(picks)
      .lean();

    cheapestTotal += items.reduce((sum, item) => sum + item.price, 0);
  }
  return cheapestTotal;
}

/**
 * Calculate savings for a build-your-combo template based on cheapest items per step.
 */
export async function calculateTemplateSavings(restaurantId, steps, templatePrice) {
  const cheapestTotal = await getCheapestSumForTemplateSteps(restaurantId, steps);
  return Math.max(0, cheapestTotal - templatePrice);
}

/**
 * Template price must be strictly less than sum of cheapest items per step (real "deal").
 */
export async function validateTemplateDealPricing(restaurantId, steps, templatePrice) {
  const price = Number(templatePrice);
  if (!Number.isFinite(price) || price <= 0) {
    return { valid: false, error: 'Template price must be a positive number' };
  }
  const cheapestTotal = await getCheapestSumForTemplateSteps(restaurantId, steps);
  if (price >= cheapestTotal) {
    return {
      valid: false,
      error: `Combo price must be less than the sum of cheapest items per step (₹${cheapestTotal}).`,
    };
  }
  return { valid: true, cheapestTotal };
}

function normStepLabel(s) {
  return String(s || '')
    .trim()
    .toLowerCase();
}

/**
 * Validate a build-your-combo cart line and build the persisted order item.
 * @param {object} line - { comboTemplateId, comboSelections, quantity, price? }
 * @returns {Promise<{ valid: boolean, error?: string, orderItem?: object, prepTime?: number }>}
 */
export async function validateBuildYourComboLine(restaurantId, line) {
  const templateId = line.comboTemplateId;
  if (!templateId) {
    return { valid: false, error: 'comboTemplateId is required' };
  }

  const qty = Number(line.quantity);
  if (!Number.isInteger(qty) || qty < 1) {
    return { valid: false, error: 'Invalid quantity for combo line' };
  }

  const template = await ComboTemplate.findOne({
    _id: templateId,
    restaurantId,
    isActive: true,
  }).lean();

  if (!template) {
    return { valid: false, error: 'Combo template not found or inactive' };
  }

  const templatePrice = Number(template.price);
  if (line.price != null && Number(line.price) !== templatePrice) {
    return { valid: false, error: 'Combo line price does not match template price' };
  }

  const deal = await validateTemplateDealPricing(restaurantId, template.steps, templatePrice);
  if (!deal.valid) {
    return { valid: false, error: deal.error };
  }

  const rawSelections = Array.isArray(line.comboSelections) ? line.comboSelections : [];
  if (rawSelections.length === 0) {
    return { valid: false, error: 'comboSelections required for build-your-combo' };
  }

  const used = new Set();
  const resolvedSelections = [];

  for (const step of template.steps) {
    const stepKey = normStepLabel(step.label);
    const pickIndices = [];
    for (let idx = 0; idx < rawSelections.length; idx++) {
      if (used.has(idx)) continue;
      if (normStepLabel(rawSelections[idx].step) === stepKey) pickIndices.push(idx);
    }
    const maxP = Math.max(1, Math.min(5, Number(step.maxPicks) || 1));
    if (pickIndices.length === 0) {
      return { valid: false, error: `Missing selection for step "${step.label}"` };
    }
    if (pickIndices.length > maxP) {
      return { valid: false, error: `Too many picks for step "${step.label}"` };
    }

    for (const idx of pickIndices) {
      used.add(idx);
      const sel = rawSelections[idx];
      const mid = sel.menuItemId;
      if (!mid) {
        return { valid: false, error: 'Each combo selection must include menuItemId' };
      }
      const menuItem = await MenuItem.findOne({
        _id: mid,
        restaurantId,
        isAvailable: true,
        category: step.category,
      }).lean();

      if (!menuItem) {
        return {
          valid: false,
          error: `Invalid or unavailable item for step "${step.label}" (category ${step.category})`,
        };
      }

      resolvedSelections.push({
        step: step.label,
        menuItemId: menuItem._id,
        name: menuItem.name,
        variantId: sel.variantId != null ? String(sel.variantId).slice(0, 80) : undefined,
      });
    }
  }

  if (used.size !== rawSelections.length) {
    return { valid: false, error: 'Unknown or duplicate combo selections' };
  }

  const menuDocs = await MenuItem.find({
    _id: { $in: resolvedSelections.map((s) => s.menuItemId) },
    restaurantId,
  })
    .select('prepTime')
    .lean();
  const prepMap = Object.fromEntries(menuDocs.map((m) => [m._id.toString(), m.prepTime ?? 10]));
  const maxPrep = Math.max(...resolvedSelections.map((s) => prepMap[s.menuItemId.toString()] ?? 10), 10);

  const orderItem = {
    name: template.name,
    price: templatePrice,
    quantity: qty,
    isCombo: true,
    comboTemplateId: template._id,
    comboSelections: resolvedSelections,
    courseOrder: 3,
    source: ['manual', 'upsell', 'checkout_upsell', 'reorder', 'mood', 'waiter'].includes(line.source)
      ? line.source
      : 'manual',
  };

  return { valid: true, orderItem, prepTime: maxPrep };
}

export function isBuildYourComboRequestLine(line) {
  if (!line?.comboTemplateId) return false;
  if (line.menuItemId) return false;
  return true;
}

/**
 * Recalculate comboSavings for all fixed combos referencing a given menu item.
 * Called when an item's price changes.
 */
export async function recalculateComboSavingsForItem(restaurantId, menuItemId) {
  const combos = await MenuItem.find({
    restaurantId,
    isCombo: true,
    'comboItems.menuItemId': menuItemId,
  });

  for (const combo of combos) {
    const result = await validateComboItems(restaurantId, combo.comboItems);
    if (result.valid) {
      combo.comboSavings = calculateComboSavings(combo.price, result.items);
      await combo.save();
    }
  }
}
