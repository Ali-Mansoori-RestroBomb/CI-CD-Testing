import crypto from 'crypto';
import Restaurant from '../models/Restaurant.js';
import { normalizePhoneForLookup } from '../models/Customer.js';
import { hasPlanFeature } from '../config/plans.js';
import { brain } from './brainClient.js';

export function buildOrderItemsForBrainMemory(items) {
  if (!Array.isArray(items)) return [];
  return items
    .map((i) => ({
      menuItemId: i.menuItemId?.toString?.() ?? i.menuItemId,
      name: i.name || '',
      quantity: i.quantity ?? 1,
    }))
    .filter((i) => i.menuItemId);
}

/**
 * After an order is served or delivered, sync last order / favorites / mood to Brain (Supabase).
 * Fire-and-forget: never throws; skips if plan or phone missing.
 */
export function scheduleBrainCustomerMemoryUpdate(restaurantId, order) {
  if (!restaurantId || !order?.customerPhone) return;

  Restaurant.findById(restaurantId)
    .select('plan')
    .lean()
    .then((restaurant) => {
      if (!hasPlanFeature(restaurant, 'repeatCustomer')) return;
      const normalized = normalizePhoneForLookup(String(order.customerPhone));
      if (!normalized) return;
      const rid = restaurantId.toString?.() ?? String(restaurantId);
      const phoneHash = crypto.createHash('sha256').update(`${rid}:${normalized}`).digest('hex');
      const order_items = buildOrderItemsForBrainMemory(order.items);
      const name = (order.customerName || '').trim().slice(0, 200);
      const moodRaw = order.moodSelected != null ? String(order.moodSelected).trim() : '';
      const preferred_mood = moodRaw ? moodRaw.slice(0, 120) : undefined;

      brain
        .updateCustomerMemory({
          restaurant_id: rid,
          phone_hash: phoneHash,
          name,
          order_items,
          ...(preferred_mood ? { preferred_mood } : {}),
        })
        .catch(() => {});
    })
    .catch(() => {});
}
