/**
 * comboCache.service.js
 *
 * getActiveComboOffers(restaurantId) → Array of currently-live combo offers.
 * Mirrors offerPrice.service.js: queries type:'combo' offers in date range +
 * isActive, filters each through isOfferLiveNow (dailyWindow/days), and caches
 * per restaurant for 60s. Combos are an automatic layer (see resolveAutoCombos).
 */
import Offer from '../models/Offer.js';
import { isOfferLiveNow } from './offerTiming.js';

const CACHE_TTL_MS = 60_000;
const _cache = new Map(); // restaurantIdStr -> { value: Array, expires: number }

export function clearComboOfferCache() { _cache.clear(); }

export async function getActiveComboOffers(restaurantId) {
  const key = String(restaurantId);
  const now = new Date();
  const cached = _cache.get(key);
  if (cached && cached.expires > now.getTime()) return cached.value;

  const offers = await Offer.find({
    restaurantId,
    type: 'combo',
    isActive: true,
    startAt: { $lte: now },
    endAt: { $gte: now },
  }).lean();

  const live = offers.filter((o) => isOfferLiveNow(o, now));
  _cache.set(key, { value: live, expires: now.getTime() + CACHE_TTL_MS });
  return live;
}
