/**
 * Strip every gateway credential from a paymentConfig before it leaves the server on a
 * general-purpose route (GET/PATCH /restaurants/me, which any staff role can read).
 *
 * Removes any key that is, or looks like, a secret: *Encrypted, *Secret*, merchantKey,
 * salt*. Replaces the ones the UI cares about with `...Set` booleans so nothing that
 * needs "is it configured?" breaks. The owner's dedicated route
 * (GET /restaurants/me/payment-config) builds its own response and is unaffected.
 */
const SECRET_KEY_RE = /encrypted|secret|merchantkey|salt/i;

export function sanitizePaymentConfig(paymentConfig) {
  if (!paymentConfig || typeof paymentConfig !== 'object') return paymentConfig;
  const out = { ...paymentConfig };
  for (const gw of ['razorpay', 'cashfree', 'phonepe', 'paytm']) {
    const src = paymentConfig[gw];
    if (!src || typeof src !== 'object') continue;
    const clean = {};
    for (const [k, v] of Object.entries(src)) {
      if (SECRET_KEY_RE.test(k)) {
        clean[`${k.replace(/Encrypted$/, '')}Set`] = !!v;
      } else {
        clean[k] = v;
      }
    }
    // Legacy plaintext + encrypted may both map to the same flag; OR them.
    if ('webhookSecretSet' in clean) {
      clean.webhookSecretSet = !!(src.webhookSecret || src.webhookSecretEncrypted);
    }
    out[gw] = clean;
  }
  return out;
}
