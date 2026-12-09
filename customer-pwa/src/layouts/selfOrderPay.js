/**
 * Decide how a self-order-QR checkout should pay, given the store's configured
 * payment mode and (for 'both') the customer's choice.
 *   counter → always pay at counter (today's behavior)
 *   online  → always pay online before the order fires
 *   both    → honor the customer's pick ('online' | 'counter'); default counter
 * Returns 'online' | 'counter'.
 */
export function resolveSelfOrderPay(mode, chosen) {
  if (mode === 'online') return 'online';
  if (mode === 'both') return chosen === 'online' ? 'online' : 'counter';
  return 'counter';
}
