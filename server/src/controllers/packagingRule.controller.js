// server/src/controllers/packagingRule.controller.js
import PackagingRule from '../models/PackagingRule.js';
import { refuseIfInventoryV2 } from '../services/v2/inventoryFlag.js';

const VALID_SCOPES = ['order_type', 'dish', 'bill'];

function assertRestaurantMatch(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

export async function listPackagingRules(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const rules = await PackagingRule.find({ restaurantId }).sort({ createdAt: -1 }).lean();
    res.json(rules);
  } catch (err) {
    next(err);
  }
}

export async function createPackagingRule(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (await refuseIfInventoryV2(restaurantId, res, 'This outlet is on the new inventory.')) return;
    const { name, scope, match, items, variantMatch, orderTypeMatch } = req.body;

    if (!scope || !VALID_SCOPES.includes(scope)) {
      return res.status(400).json({ error: `scope must be one of: ${VALID_SCOPES.join(', ')}` });
    }

    // order_type and dish scopes require a non-empty match value
    if ((scope === 'order_type' || scope === 'dish') && !match) {
      return res.status(400).json({ error: `match is required for scope "${scope}"` });
    }

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'items must be a non-empty array' });
    }

    const rule = await PackagingRule.create({
      restaurantId,
      name,
      scope,
      match: match ?? null,
      // Optional dish-scope conditions (ignored for other scopes).
      variantMatch: scope === 'dish' ? (variantMatch ?? null) : null,
      orderTypeMatch: scope === 'dish' ? (orderTypeMatch ?? null) : null,
      items,
    });

    res.status(201).json(rule);
  } catch (err) {
    next(err);
  }
}

export async function updatePackagingRule(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (await refuseIfInventoryV2(restaurantId, res, 'This outlet is on the new inventory.')) return;
    const { ruleId } = req.params;

    const rule = await PackagingRule.findOne({ _id: ruleId, restaurantId });
    if (!rule) return res.status(404).json({ error: 'Packaging rule not found' });

    const { name, scope, match, items, active, variantMatch, orderTypeMatch } = req.body;

    if (name !== undefined) rule.name = name;
    if (scope !== undefined) {
      if (!VALID_SCOPES.includes(scope)) {
        return res.status(400).json({ error: `scope must be one of: ${VALID_SCOPES.join(', ')}` });
      }
      rule.scope = scope;
    }
    // Validate match against the effective scope (after any scope update)
    const effectiveScope = scope !== undefined ? scope : rule.scope;
    if ((effectiveScope === 'order_type' || effectiveScope === 'dish') && match !== undefined && !match) {
      return res.status(400).json({ error: `match is required for scope "${effectiveScope}"` });
    }
    if (match !== undefined) rule.match = match;
    if (variantMatch !== undefined) rule.variantMatch = variantMatch ?? null;
    if (orderTypeMatch !== undefined) rule.orderTypeMatch = orderTypeMatch ?? null;
    // Dish-scope conditions never apply to bill/order_type scopes — clear them.
    if (effectiveScope !== 'dish') { rule.variantMatch = null; rule.orderTypeMatch = null; }
    if (items !== undefined) {
      if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'items must be a non-empty array' });
      }
      rule.items = items;
    }
    if (active !== undefined) rule.active = active;

    await rule.save();
    res.json(rule);
  } catch (err) {
    next(err);
  }
}

export async function deletePackagingRule(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (await refuseIfInventoryV2(restaurantId, res, 'This outlet is on the new inventory.')) return;
    const { ruleId } = req.params;

    const rule = await PackagingRule.findOne({ _id: ruleId, restaurantId });
    if (!rule) return res.status(404).json({ error: 'Packaging rule not found' });

    await rule.deleteOne();
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}
