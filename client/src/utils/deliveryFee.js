/**
 * The delivery fee a cashier types at the POS (BUG-025).
 *
 * `<input type="number" min="0">` does not stop a typed "-20", and the screens
 * used to add whatever was there straight into the total — a negative fee
 * shrank the bill on screen while the server quietly used a different figure.
 * Both POS screens read the fee through here, so the total they show and the
 * punch they send can only ever use a valid fee.
 *
 * Mirrors MAX_DELIVERY_FEE in server/src/controllers/order.controller.js.
 */
export const MAX_DELIVERY_FEE = 5000;

/** @returns {{ fee: number, error: string|null }} — fee is 0 whenever error is set. */
export function parseDeliveryFee(raw) {
  if (raw === '' || raw === null || raw === undefined) return { fee: 0, error: null };
  const n = Number(raw);
  if (!Number.isFinite(n)) return { fee: 0, error: 'Enter the fee as a number' };
  if (n < 0) return { fee: 0, error: "Delivery fee can't be negative" };
  if (n > MAX_DELIVERY_FEE) return { fee: 0, error: `Delivery fee can't be more than ₹${MAX_DELIVERY_FEE}` };
  return { fee: Math.round(n * 100) / 100, error: null };
}
