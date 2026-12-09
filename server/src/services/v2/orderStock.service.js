import mongoose from 'mongoose';
import InventoryAlert from '../../models/InventoryAlert.js';
import { collectOrderDeltas } from './orderScopes.js';
import { applyStockChange } from './stockLedger.service.js';

/**
 * Record a deduction problem where an owner will actually see it.
 *
 * The legacy engine swallowed every failure into console.error behind a
 * fire-and-forget response, so a deduction that never happened was invisible
 * forever — the stock report simply drifted. An alert row is the difference
 * between a silent wrong number and a visible one.
 */
async function raiseAlert(restaurantId, orderId, detail) {
  try {
    await InventoryAlert.create({
      restaurantId,
      ingredientId: new mongoose.Types.ObjectId(), // not ingredient-specific
      ingredientName: 'Order stock',
      alertType: 'stock_apply_failed',
      severity: 'critical',
      details: { orderId: orderId ? String(orderId) : null },
      suggestedAction: detail,
    });
    return true;
  } catch (err) {
    // An alert that cannot be written must not mask the original problem.
    console.error('[orderStock] could not record stock_apply_failed alert:', err.message);
    return false;
  }
}

async function applySigned(order, restaurantId, meta, sign) {
  let collected;
  try {
    collected = await collectOrderDeltas(order, restaurantId, {
      includeOrderScopes: meta.includeOrderScopes !== false,
    });
  } catch (err) {
    // The collect phase used to sit outside this try, so a database blip while
    // reading recipes threw straight past raiseAlert: nothing was deducted AND
    // nothing was recorded. A failure that leaves no trace is the one failure
    // mode this engine exists to end.
    await raiseAlert(restaurantId, order?._id, `Stock could not be calculated: ${err.message}`);
    throw err;
  }
  const { deltas, unresolved } = collected;

  // A line with no menuItemId is a real problem when stock is going OUT: the
  // owner has an order consuming something nobody can account for, and the alert
  // is how they find out. Coming back IN it is not a problem at all — nothing was
  // deducted for that line, so restoring nothing is the exact inverse and no
  // number is wrong. Raising `stock_apply_failed` at severity `critical` there
  // reported a failure that had not happened: an aggregator bill with one
  // unmapped dish wrote a fresh critical alert on every rejection, on top of the
  // `unmapped_item` AggregatorAlert that already reports the same gap properly,
  // once per dish per day. Scoped to this one reason so any future unresolved
  // kind still speaks up in both directions.
  const reportable = sign < 0 ? unresolved : unresolved.filter((u) => u.reason !== 'no_menu_item');

  let alerted = false;
  if (reportable.length) {
    alerted = await raiseAlert(
      restaurantId, order?._id,
      reportable.map((u) => u.detail).join(' · '),
    );
  }

  const changes = [...deltas.entries()]
    .filter(([, qty]) => qty > 0)
    .map(([ingredientId, qty]) => ({ ingredientId, delta: sign * qty }));

  if (!changes.length) {
    return { applied: 0, deltas: Object.fromEntries(deltas), unresolved, alerted };
  }

  try {
    const res = await applyStockChange(restaurantId, changes, {
      type: sign < 0 ? 'consumption' : 'adjustment',
      referenceType: meta.referenceType || 'order',
      referenceId: order?._id,
      performedBy: meta.performedBy,
      note: meta.note,
    });
    return { applied: res.applied, deltas: Object.fromEntries(deltas), unresolved, alerted };
  } catch (err) {
    // Raise the alert, then rethrow. Unlike the legacy path this does NOT
    // swallow — orderRound.service.js carries a comment claiming a stock
    // failure must abort before the items reach the bill, which was
    // unreachable because the function it called could never throw.
    await raiseAlert(restaurantId, order?._id, `Stock could not be applied: ${err.message}`);
    throw err;
  }
}

/**
 * Deduct everything one order consumes, across every rule scope it touches.
 *
 * @param {{ _id?: any, orderType?: string, items: Array }} order - the WHOLE order
 * @param {string|ObjectId} restaurantId
 * @param {{ performedBy?: any, referenceType?: string, note?: string, includeOrderScopes?: boolean }} meta
 *   `includeOrderScopes: false` when `order` is only part of a bill — see
 *   `collectOrderDeltas`. `stockRouter` sets it from its `partial` option.
 */
export async function applyOrderStock(order, restaurantId, meta = {}) {
  return applySigned(order, restaurantId, meta, -1);
}

/**
 * Give back everything an order consumed. Exact inverse of applyOrderStock,
 * computed from the same rules rather than from a stored deduction, so a
 * recipe edited between order and cancel restores what the rules say today.
 *
 * Takes the same `includeOrderScopes` as applyOrderStock, and for the same
 * reason: a per-line void or removal is part of a bill that still exists, so it
 * must not hand back that bill's once-per-order rules.
 */
export async function restoreOrderStock(order, restaurantId, meta = {}) {
  return applySigned(order, restaurantId, { ...meta, referenceType: meta.referenceType || 'order_cancel' }, +1);
}
