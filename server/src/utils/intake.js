/**
 * Order intake channel — which surface created an order. Distinguishes the three
 * flows that all persist as orderType:'counter' (self-order QR, kiosk, staff punch).
 * Mirrors the enum on Order.intake (server/src/models/Order.js).
 */
export const ALLOWED_INTAKE = ['pos', 'self_qr', 'kiosk', 'qr_dinein', 'online'];

/** Default intake derived from the resolved order shape when the client sends none. */
export function deriveIntake({ isCounter, isDelivery } = {}) {
  if (isDelivery) return 'online';
  if (isCounter) return 'self_qr';
  return 'qr_dinein';
}

/** Client-supplied intake wins when it is in the enum; otherwise fall back to the derived default. */
export function resolveIntake(bodyIntake, shape = {}) {
  return ALLOWED_INTAKE.includes(bodyIntake) ? bodyIntake : deriveIntake(shape);
}

/**
 * The intakes that mean "the customer placed this themselves in the app".
 * Excludes 'kiosk' (that customer is at the counter waiting for the slip) and
 * 'pos' (staff punched it).
 */
export const APP_INTAKES = ['self_qr', 'qr_dinein', 'online'];

/**
 * Whether this order should print NO bill because the outlet asked for app
 * orders to produce a kitchen ticket only (settings.billPrint.skipForAppOrders).
 *
 * Lives here, used by every path that prints a customer order's receipt —
 * createOrder, approve (orderApproval.controller.js) and prepaid
 * (payment.controller.js). It was first written inline in createOrder alone,
 * and La Tinns kept getting bills (2026-11-13) because their outlet holds app
 * orders for approval, so the receipt was printed by the APPROVE path, which
 * knew nothing about the setting. Three call sites, one rule, or it drifts again.
 *
 * Reads order.intake (persisted at punch), not a request field: by the time a
 * ticket prints there may be no request to read.
 *
 * @param {{ intake?: string }} order
 * @param {{ settings?: { billPrint?: { skipForAppOrders?: boolean } } }} restaurant
 * @returns {boolean}
 */
export function shouldSkipAppBill(order, restaurant) {
  if (restaurant?.settings?.billPrint?.skipForAppOrders !== true) return false;
  return APP_INTAKES.includes(order?.intake);
}
