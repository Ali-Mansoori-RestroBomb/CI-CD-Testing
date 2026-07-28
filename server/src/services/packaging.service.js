/**
 * packaging.service.js
 *
 * Deducts / restores packaging ingredient stock based on PackagingRule documents.
 *
 * Rule scopes:
 *   bill       — applied once per order (each rule item × 1)
 *   order_type — applied when rule.match === order.orderType (once per order)
 *   dish       — applied once PER matching order line × that line's quantity
 *
 * ALL stock mutations go through updateIngredientStock (the one write path).
 * BOTH exported functions are NON-FATAL — they log + swallow errors and NEVER
 * throw, so a packaging misconfiguration can never block order create/cancel.
 *
 * @module packaging.service
 */

import PackagingRule from '../models/PackagingRule.js';
import { updateIngredientStock as _updateIngredientStock } from './stockMutator.service.js';

/**
 * Compute per-ingredient packaging deltas for the given order.
 * Returns a Map<string, number> of ingredientId → quantity (always positive).
 * Returns an empty Map when no rules apply.
 *
 * @param {Array<PackagingRule>} rules - active rules for the restaurant
 * @param {{ orderType: string, items: Array<{ menuItemId: ObjectId|string, quantity: number }> }} order
 * @returns {Map<string, number>}
 */
function computeDeltas(rules, order) {
  const deltas = new Map();

  for (const rule of rules) {
    if (rule.scope === 'bill') {
      // Once per order — apply each packaging item as-is
      for (const item of rule.items) {
        const id = String(item.ingredientId);
        deltas.set(id, (deltas.get(id) || 0) + item.quantity);
      }
    } else if (rule.scope === 'order_type') {
      if (rule.match === order.orderType) {
        for (const item of rule.items) {
          const id = String(item.ingredientId);
          deltas.set(id, (deltas.get(id) || 0) + item.quantity);
        }
      }
    } else if (rule.scope === 'dish') {
      // Optional order-type condition: when set, skip the whole rule unless the
      // order matches (e.g. waffle plate ONLY for dine_in).
      if (rule.orderTypeMatch && order.orderType !== rule.orderTypeMatch) continue;
      // Apply for EACH matching order line, scaled by line quantity
      for (const line of order.items) {
        if (String(line.menuItemId) !== rule.match) continue;
        // Optional variant condition: when set, only lines of that variant count
        // (e.g. Small bowl-cake → small bowl, Medium → medium bowl).
        if (rule.variantMatch && line.variantKey !== rule.variantMatch) continue;
        const lineQty = line.quantity || 1;
        for (const item of rule.items) {
          const id = String(item.ingredientId);
          deltas.set(id, (deltas.get(id) || 0) + item.quantity * lineQty);
        }
      }
    }
  }

  return deltas;
}

/**
 * Deduct packaging ingredients when an order is placed.
 * Non-fatal: errors are logged and swallowed.
 *
 * @param {{ _id: ObjectId, orderType: string, items: Array }} order
 * @param {string|ObjectId} restaurantId
 * @param {{ performedBy?: string|ObjectId }} meta
 * @param {Function} [_updateStock] - injectable for tests (defaults to real mutator)
 */
export async function deductPackaging(
  order,
  restaurantId,
  meta = {},
  _updateStock = _updateIngredientStock
) {
  try {
    const rules = await PackagingRule.find({ restaurantId, active: true }).lean();
    if (!rules.length) return;

    const deltas = computeDeltas(rules, order);
    if (deltas.size === 0) return;

    const updates = [...deltas.entries()].map(([ingredientId, qty]) => ({
      ingredientId,
      delta: -qty, // negative = consumption
    }));

    await _updateStock(restaurantId, updates, {
      source: 'order',
      referenceType: 'order',
      referenceId: order._id,
      performedBy: meta.performedBy,
    });
  } catch (err) {
    console.error('[packaging] deductPackaging error (non-fatal):', err?.message);
  }
}

/**
 * Restore packaging ingredients when an order is cancelled (full-order cancel only).
 * Non-fatal: errors are logged and swallowed.
 *
 * @param {{ _id: ObjectId, orderType: string, items: Array }} order
 * @param {string|ObjectId} restaurantId
 * @param {{ performedBy?: string|ObjectId }} meta
 * @param {Function} [_updateStock] - injectable for tests
 */
export async function restorePackaging(
  order,
  restaurantId,
  meta = {},
  _updateStock = _updateIngredientStock
) {
  try {
    const rules = await PackagingRule.find({ restaurantId, active: true }).lean();
    if (!rules.length) return;

    const deltas = computeDeltas(rules, order);
    if (deltas.size === 0) return;

    const updates = [...deltas.entries()].map(([ingredientId, qty]) => ({
      ingredientId,
      delta: qty, // positive = restoration
    }));

    await _updateStock(restaurantId, updates, {
      source: 'order',
      referenceType: 'order',
      referenceId: order._id,
      performedBy: meta.performedBy,
    });
  } catch (err) {
    console.error('[packaging] restorePackaging error (non-fatal):', err?.message);
  }
}
