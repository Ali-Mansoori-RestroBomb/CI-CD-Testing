/**
 * offerPrice.service.js
 *
 * Resolver for price_override offers (automatic happy-hour prices).
 *
 * getActivePriceOverrides(restaurantId)
 *   → Map<itemIdStr, number>
 *
 * Queries all price_override offers for the restaurant that are currently in
 * their date range and isActive, filters each through isOfferLiveNow (which
 * also checks dailyWindow / days restrictions from Task 1), then builds a
 * Map<itemIdStr, newPrice> keeping the LOWEST price on collision.
 *
 * A short in-memory TTL cache (60s) keyed by String(restaurantId) prevents
 * re-hitting Mongo on every menu request and every order-validation call.
 *
 * price_override is SEPARATE from resolveAppliedOffer — it's an automatic
 * price layer, never a "selected" discount offer.
 */

import Offer from '../models/Offer.js';
import { isOfferLiveNow } from './offerTiming.js';

/** TTL in milliseconds (60 seconds). */
const CACHE_TTL_MS = 60_000;

/**
 * Cache: Map<restaurantIdStr, { value: Map<itemIdStr, number>, expires: number }>
 */
const _cache = new Map();

/**
 * Clear the entire price-override cache.
 * Exported for use in tests and for cache invalidation on offer CRUD.
 */
export function clearPriceOverrideCache() {
  _cache.clear();
}

/**
 * Returns a Map<itemIdStr, newPrice> of all currently-active price overrides
 * for the given restaurant. Lowest price wins when a dish appears in multiple
 * active offers.
 *
 * @param {import('mongoose').Types.ObjectId|string} restaurantId
 * @returns {Promise<Map<string, number>>}
 */
export async function getActivePriceOverrides(restaurantId) {
  const key = String(restaurantId);
  const now = new Date();

  // Cache hit
  const cached = _cache.get(key);
  if (cached && cached.expires > now.getTime()) {
    return cached.value;
  }

  // Query: price_override offers within the date range, isActive
  const offers = await Offer.find({
    restaurantId,
    type: 'price_override',
    isActive: true,
    startAt: { $lte: now },
    endAt:   { $gte: now },
  }).lean();

  // Build the Map — lower price wins on collision
  const map = new Map();

  for (const offer of offers) {
    // Filter through the full liveness helper (includes dailyWindow + days checks)
    if (!isOfferLiveNow(offer, now)) continue;

    if (!Array.isArray(offer.priceOverrides)) continue;

    for (const { itemId, newPrice } of offer.priceOverrides) {
      if (itemId == null || !Number.isFinite(newPrice) || newPrice < 0) continue;
      const idStr = String(itemId);
      const existing = map.get(idStr);
      if (existing === undefined || newPrice < existing) {
        map.set(idStr, newPrice);
      }
    }
  }

  // Store in cache
  _cache.set(key, { value: map, expires: now.getTime() + CACHE_TTL_MS });

  return map;
}
