/**
 * client/src/api/upsell.js
 *
 * Dashboard-side helpers for the upsell engine.
 * Mirror the customer-PWA helpers (customer-pwa/src/api.js) but use the
 * authed dashboard axiosInstance against the same /public/… routes (no
 * auth required there — public limiter only).
 */
import axios from './axiosInstance.js';

/**
 * Fetch upsell pairings seeded by a single trigger item.
 * Best-effort — callers must catch / ignore errors.
 *
 * @param {string} restaurantId
 * @param {string} itemId  — menuItemId of the trigger item
 * @param {'fastPos'|'flashPos'} [surface] — which POS is asking; the server answers [] when upsell is off there
 * @returns {Promise<Array<{ menuItemId: string, name: string, price: number, imageUrl?: string }>>}
 */
export async function getUpsellPairings(restaurantId, itemId, surface) {
  const { data } = await axios.get(
    `/public/restaurants/${restaurantId}/upsell/pairings`,
    { params: { itemId, surface } }
  );
  return Array.isArray(data) ? data : [];
}

/**
 * Track an upsell event (impression or conversion). Fire-and-forget — never throws.
 *
 * @param {string} restaurantId
 * @param {{ type: string, triggerItemId?: string, suggestedItemId?: string, source?: string }} payload
 */
export function trackUpsell(
  restaurantId,
  { type, triggerItemId, suggestedItemId, source = 'pairing' }
) {
  axios
    .post(`/public/restaurants/${restaurantId}/upsell/track`, {
      type,
      triggerItemId: triggerItemId || undefined,
      suggestedItemId: suggestedItemId || undefined,
      source: ['pairing', 'checkout_upsell', 'size_nudge', 'waiter'].includes(source)
        ? source
        : 'pairing',
    })
    .catch(() => {});
}
