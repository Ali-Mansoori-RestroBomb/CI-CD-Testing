/**
 * How the PWA (customer's own phone) should drive a gateway checkout:
 *   'redirect' — navigate the browser to the gateway's hosted page (PhonePe v2).
 *   'popup'    — open the gateway's in-page JS checkout (Razorpay/Cashfree/Paytm).
 */
export function resolvePwaPayAction(gateway) {
  return gateway === 'phonepe' ? 'redirect' : 'popup';
}

// Redirect flows leave the app, so the order/restaurant context must survive the
// round-trip. Stash it before redirecting; the /payment/callback route reads it back.
const PENDING_KEY = 'tableos_pending_payment';

export function savePendingPayment(ctx) {
  try {
    if (!ctx?.restaurantId || !ctx?.orderId) return;
    localStorage.setItem(PENDING_KEY, JSON.stringify({ ...ctx, at: Date.now() }));
  } catch { /* fail soft */ }
}

export function loadPendingPayment() {
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function clearPendingPayment() {
  try { localStorage.removeItem(PENDING_KEY); } catch { /* fail soft */ }
}
