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
