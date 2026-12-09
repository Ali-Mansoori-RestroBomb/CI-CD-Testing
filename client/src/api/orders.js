import axios from './axiosInstance.js';
import { getDeviceId } from '../services/offlineDevice.js';
import { stopRingForRef } from '../services/ringAlert.js';

export async function markItemsServed(restaurantId, entries) {
  const { data } = await axios.post(`/restaurants/${restaurantId}/orders/mark-items-served`, { entries });
  return data;
}

/**
 * Add one more of an item to a spot's running order — a fresh single-item order
 * round (its own KOT), same path "Add items" uses. `item` comes from the bill line
 * and must carry menuItemId (+ optional variant / selectedModifiers) so the re-add
 * reconstructs the exact same line.
 */
export async function addSpotItem(restaurantId, tableId, item, quantity = 1) {
  const line = {
    menuItemId: item.menuItemId,
    quantity,
    // Server contract: variant price only; it re-resolves modifiers and adds their total.
    price: item.price,
    ...(item.variantKey ? { variantKey: item.variantKey, variantLabel: item.variantLabel } : {}),
    ...(Array.isArray(item.selectedModifiers) && item.selectedModifiers.length
      ? {
          selectedModifiers: item.selectedModifiers.map((m) => ({
            modifierGroupId: m.modifierGroupId,
            optionId: m.optionId,
          })),
        }
      : {}),
  };
  const { data } = await axios.post(`/restaurants/${restaurantId}/orders/manual`, {
    tableId,
    items: [line],
    // Which till rang this. Counter orders share one table, so the device is the
    // only thing that can tell the Main counter from the Toy shop when the bill
    // needs to print at the right one.
    deviceId: getDeviceId(),
  });
  return data;
}

/**
 * Cancel an order.
 * For unsettled orders, only reason is required.
 * For settled orders, password is also required (server enforces this).
 */
export async function cancelOrder(restaurantId, orderId, { reason = '', password } = {}) {
  const body = { reason };
  if (password) body.password = password;
  const { data } = await axios.post(`/restaurants/${restaurantId}/orders/${orderId}/cancel`, body);
  return data;
}

/**
 * Approve a pending_approval order. Returns { order }.
 *
 * Silences the bell for THIS order. The ring exists so staff notice a customer's
 * app order and accept or reject it, so accepting it is answering it — the
 * alternative is a captain who has just tapped Accept hunting for a notification
 * to stop the noise. Done here rather than in the three screens that approve
 * (OrdersPage, OrderDetailDrawer, PendingApprovalBar) so a fourth cannot forget.
 */
export async function approveOrder(restaurantId, orderId) {
  const { data } = await axios.patch(`/restaurants/${restaurantId}/orders/${orderId}/approve`, {});
  stopRingForRef(orderId);
  return data;
}

/**
 * Reject a pending_approval order.
 * @param {string} reason - required rejection reason (captainNote)
 * Returns { order }.
 */
export async function rejectOrder(restaurantId, orderId, reason) {
  const { data } = await axios.patch(`/restaurants/${restaurantId}/orders/${orderId}/reject`, { captainNote: reason });
  // Rejecting is answering the bell too — see approveOrder.
  stopRingForRef(orderId);
  return data;
}

/**
 * Void a single line item from an order.
 * @param {string} restaurantId
 * @param {string} orderId
 * @param {string} itemId  - order.items[n]._id
 * @param {{ reason: string, reasonNote?: string, password?: string, refund?: boolean }} body
 *   reason: 'cancelled'|'wrong_qty'|'wrong_price'|'customer_complaint'|'other'
 *   password: required by server when order.payment.status === 'paid'
 *   refund: customer gets money back — server checks the acting role can
 *     approve one (BUG-004), only meaningful alongside password
 */
export async function voidOrderItem(restaurantId, orderId, itemId, { reason, reasonNote, password, refund } = {}) {
  const body = { reason };
  if (reasonNote) body.reasonNote = reasonNote;
  if (password) body.password = password;
  if (refund) body.refund = true;
  const { data } = await axios.post(
    `/restaurants/${restaurantId}/orders/${orderId}/items/${itemId}/cancel`,
    body
  );
  return data;
}

/**
 * Remove ONE unit of an item (the "−" on the spot sheet — undo an accidental extra).
 * qty>1 → reduces by 1; qty==1 → removes the line. Password only for settled orders.
 */
export async function decrementOrderItem(restaurantId, orderId, itemId, { password } = {}) {
  const body = password ? { password } : {};
  const { data } = await axios.post(
    `/restaurants/${restaurantId}/orders/${orderId}/items/${itemId}/decrement`,
    body
  );
  return data;
}

/**
 * Reconcile (edit) an order — add/remove/change-qty items, adjust manual discount
 * and/or ad-hoc charges, optionally send newly-added items to the kitchen.
 * Owner/manager only (server-enforced). Returns { order, delta } where delta is
 * only meaningful for already-paid orders (>0 = customer owes more, <0 = refund due).
 * @param {{ items: Array<{ _id?: string, menuItemId: string, quantity: number, variantKey?: string }>,
 *           manualDiscount?: { amount: number, reason?: string } | null,
 *           charges?: Array<{ name: string, amount: number }>,
 *           sendKot?: boolean, note?: string }} body
 */
export async function reconcileOrder(restaurantId, orderId, body) {
  const { data } = await axios.post(`/restaurants/${restaurantId}/orders/${orderId}/reconcile`, body);
  return data;
}

/**
 * Fetch the audit trail for an order — newest first.
 * Each row: { action, performedBy: { id, name, role }, changes: [{ field, from, to }], note, createdAt }.
 */
export async function fetchOrderAudit(restaurantId, orderId) {
  const { data } = await axios.get(`/restaurants/${restaurantId}/orders/${orderId}/audit`);
  return data;
}
