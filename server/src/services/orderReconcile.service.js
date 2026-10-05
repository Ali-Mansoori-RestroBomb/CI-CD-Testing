import MenuItem from '../models/MenuItem.js';
import { routeOrderDeduction, routeOrderRestore } from './v2/stockRouter.js';
import { computeSessionBill } from './sessionBill.service.js';
import { diffFields } from './orderAudit.service.js';

const err = (status, message) => Object.assign(new Error(message), { status });

/** Resolve an added line's price/name from the menu (never trust a client price). */
async function resolveLine(restaurantId, line) {
  const mi = await MenuItem.findOne({ _id: line.menuItemId, restaurantId }).lean();
  if (!mi) throw err(400, 'Menu item not found for added line');
  let price = Number(mi.price) || 0;
  if (line.variantKey && Array.isArray(mi.priceVariants)) {
    const v = mi.priceVariants.find((pv) => pv.key === line.variantKey || pv.label === line.variantKey);
    if (v && v.price != null) price = Number(v.price);
  }
  return {
    menuItemId: mi._id, name: mi.name, price,
    quantity: Math.max(1, Number(line.quantity) || 1),
    ...(line.variantKey ? { variantKey: line.variantKey } : {}),
  };
}

/**
 * Diff payload.items against order.items, apply stock + edits, recompute totals.
 * Returns { order, delta, addedItems, changes }. Caller saves the order.
 */
export async function reconcileOrder(order, restaurant, payload) {
  if (order.status === 'cancelled') throw err(409, "Cancelled orders can't be edited");
  const restaurantId = order.restaurantId;
  const before = { subtotal: order.subtotal, total: order.total };
  const desired = Array.isArray(payload.items) ? payload.items : [];
  const desiredById = new Map(desired.filter((l) => l._id).map((l) => [String(l._id), l]));
  const addedItems = [];
  const itemChanges = [];

  // Capture "from" snapshots before any mutation so the audit diff is faithful.
  const prevDiscountAmount = order.manualDiscount?.amount ?? null;
  const prevChargesTotal = Array.isArray(order.charges)
    ? order.charges.reduce((s, c) => s + (Number(c.amount) || 0), 0)
    : 0;

  // 1. Existing lines: qty change or removal (soft void).
  for (const item of order.items) {
    if (item.billAdjustment?.voided) continue;
    const want = desiredById.get(String(item._id));
    if (!want) {
      // removed → void + restore full qty
      const originalQty = item.quantity;
      // toObject(), not a spread: every line carries billAdjustment { voided: false }
      // by default, and spreading that Mongoose nested object copies an unset
      // `refund` along with it, which save() rejects ("Cast to Object failed …
      // billAdjustment.refund"). Same pattern as table.controller's bill adjust.
      const prevAdj = item.billAdjustment && typeof item.billAdjustment.toObject === 'function'
        ? item.billAdjustment.toObject()
        : { ...(item.billAdjustment || {}) };
      item.billAdjustment = { ...prevAdj, voided: true, reason: 'other', reasonNote: 'reconcile_remove', originalQty: item.quantity, originalPrice: item.price };
      itemChanges.push({ field: 'removed', from: `${item.name}×${originalQty}`, to: null });
      try {
        await routeOrderRestore(
          { _id: order._id, orderType: order.orderType, items: [item] },
          restaurantId, { referenceType: 'reconcile', partial: true },
        );
      } catch (e) { console.warn('[reconcile] restore failed (non-fatal):', e?.message); }
      continue;
    }
    const newQty = Math.max(1, Number(want.quantity) || item.quantity);
    if (newQty !== item.quantity) {
      itemChanges.push({ field: 'qty', from: `${item.name} ${item.quantity}`, to: `${item.name} ${newQty}` });
    }
    if (newQty > item.quantity) {
      await routeOrderDeduction(
        { _id: order._id, orderType: order.orderType, items: [{ ...item.toObject(), quantity: newQty - item.quantity }] },
        restaurantId, { referenceType: 'reconcile', partial: true },
      );
    } else if (newQty < item.quantity) {
      try {
        await routeOrderRestore(
          { _id: order._id, orderType: order.orderType, items: [{ ...item.toObject(), quantity: item.quantity - newQty }] },
          restaurantId, { referenceType: 'reconcile', partial: true },
        );
      } catch (e) { console.warn('[reconcile] restore failed (non-fatal):', e?.message); }
    }
    item.quantity = newQty;
  }

  // 2. Added lines (no _id).
  for (const line of desired.filter((l) => !l._id)) {
    const resolved = await resolveLine(restaurantId, line);
    // partial: true — this line joins a bill that already paid for its box and
    // its bill-scope rules at punch. See routeOrderDeduction.
    await routeOrderDeduction(
      { _id: order._id, orderType: order.orderType, items: [resolved] },
      restaurantId, { referenceType: 'reconcile', partial: true },
    );
    order.items.push(resolved);
    addedItems.push(order.items[order.items.length - 1]);
  }

  // 3. Adjustments.
  const SETTLE_METHODS = ['cash', 'upi', 'card', 'online', 'manual'];
  let paymentChange = null;
  if (payload.paymentMethod !== undefined && payload.paymentMethod !== null) {
    const next = String(payload.paymentMethod);
    if (!SETTLE_METHODS.includes(next)) throw err(400, 'Invalid payment method');
    if (!order.paymentMethod) throw err(409, 'Order has no recorded payment to change yet');
    // Settles record payment.split even for a single tender (one line) — only a
    // genuine multi-tender split is out of scope here.
    if (Array.isArray(order.payment?.split) && order.payment.split.length > 1) throw err(409, "Split-payment orders can't change method here — re-settle instead");
    if (order.payment?.gatewayPaymentId) throw err(409, "Gateway-paid orders can't change payment method");
    if (next !== order.paymentMethod) {
      paymentChange = { field: 'payment', from: order.paymentMethod, to: next };
      order.paymentMethod = next;
      if (order.payment) {
        order.payment.method = next;
        if (order.payment.split?.length === 1) order.payment.split[0].method = next;
      }
    }
  }
  if (payload.manualDiscount !== undefined) {
    // The Edit panel sends { amount, reason } — a pre-computed rupee figure and a
    // free-text label. Store it in the shape every other writer uses (fixed type +
    // value) instead of leaning on computeSessionBill's amount-only fallback, and
    // keep the typed reason as `name` so the bill and drawer can label the line —
    // the schema has no `reason` field, so it was being silently dropped.
    const md = payload.manualDiscount;
    const amt = Number(md?.amount);
    order.manualDiscount = md && Number.isFinite(amt) && amt > 0
      ? {
          name: String(md.reason || md.name || '').trim().slice(0, 40) || undefined,
          discountType: 'fixed',
          value: amt,
          amount: amt,
        }
      : undefined;
  }
  if (Array.isArray(payload.charges)) {
    order.charges = payload.charges
      .filter((c) => c && typeof c.name === 'string' && c.name.trim() && Number(c.amount) > 0)
      .map((c) => ({ name: c.name.trim(), amount: Number(c.amount), source: 'adhoc' }));
  }

  // 4. Recompute (mirror voidOrderItem).
  const gstRate = restaurant?.settings?.gstRatePercent;
  const sessionProxy = order.manualDiscount ? { manualDiscount: order.manualDiscount } : {};
  const bill = computeSessionBill(sessionProxy, [order.toObject()], gstRate);
  order.subtotal = bill.rawSubtotal;
  order.total = bill.grandTotal;
  order.roundOff = bill.roundOff;
  // The Orders list, the drawer's discount row and its tax rows all read
  // discountAmount — not manualDiscount. Leaving it stale meant a discount applied
  // here moved the total but showed no discount line, and the drawer reconciled the
  // gap as a nonsense round-off. Every other writer (settle, punch, bill-done) sets
  // this; reconcile did not.
  order.discountAmount = Math.round(((bill.manualDiscountAmount || 0) + (bill.offerDiscountTotal || 0)) * 100) / 100;
  order.markModified('items');

  // 5. Paid delta (flag only).
  const paidAmount = order.payment?.status === 'paid' ? (order.payment.amount ?? before.total) : null;
  const delta = paidAmount != null ? Math.round((order.total - paidAmount) * 100) / 100 : 0;

  const changes = diffFields(before, { subtotal: order.subtotal, total: order.total }, ['subtotal', 'total']);
  changes.push(...itemChanges);
  if (paymentChange) changes.push(paymentChange);
  if (addedItems.length) changes.push({ field: 'added', from: null, to: addedItems.map((i) => `${i.name}×${i.quantity}`).join(', ') });
  if (payload.manualDiscount !== undefined) {
    const newDiscountAmount = order.manualDiscount?.amount ?? null;
    changes.push({ field: 'discount', from: prevDiscountAmount, to: newDiscountAmount });
  }
  if (Array.isArray(payload.charges)) {
    const newChargesTotal = order.charges.reduce((s, c) => s + (Number(c.amount) || 0), 0);
    changes.push({ field: 'charges', from: prevChargesTotal, to: newChargesTotal });
  }

  return { order, delta, addedItems, changes };
}
