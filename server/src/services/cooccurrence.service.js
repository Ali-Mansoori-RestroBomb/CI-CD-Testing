import Order from '../models/Order.js';
import MenuItem from '../models/MenuItem.js';

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const MIN_ORDERS_FOR_CRON = 50;

const cache = new Map();

function cacheKey(restaurantId) {
  return `cooccur:${restaurantId.toString()}`;
}

/**
 * Aggregate last 30 days of orders; compute item-pair counts per order.
 * Returns map: itemId -> [{ pairedItemId, count, confidence }] sorted by count desc.
 * confidence = count / totalOrders (that contained trigger item).
 */
export async function buildCooccurrenceMap(restaurantId) {
  const rid = restaurantId.toString();
  const cutoff = new Date(Date.now() - THIRTY_DAYS_MS);
  const orders = await Order.find({
    restaurantId,
    status: { $in: ['served', 'delivered'] },
    createdAt: { $gte: cutoff },
  })
    .select('items')
    .lean();

  const pairCount = new Map();
  const itemOrderCount = new Map();

  for (const order of orders) {
    const ids = [...new Set((order.items || []).map((i) => (i.menuItemId?.toString?.() ?? i.menuItemId)).filter(Boolean))];
    for (let i = 0; i < ids.length; i++) {
      const a = ids[i];
      itemOrderCount.set(a, (itemOrderCount.get(a) || 0) + 1);
      for (let j = i + 1; j < ids.length; j++) {
        const b = ids[j];
        const key = a < b ? `${a}:${b}` : `${b}:${a}`;
        pairCount.set(key, (pairCount.get(key) || 0) + 1);
      }
    }
  }

  const result = new Map();
  for (const [key, count] of pairCount.entries()) {
    const [idA, idB] = key.split(':');
    const totalA = itemOrderCount.get(idA) || 1;
    const totalB = itemOrderCount.get(idB) || 1;
    const confidenceA = count / totalA;
    const confidenceB = count / totalB;
    if (!result.has(idA)) result.set(idA, []);
    result.get(idA).push({ pairedItemId: idB, count, confidence: confidenceA });
    if (!result.has(idB)) result.set(idB, []);
    result.get(idB).push({ pairedItemId: idA, count, confidence: confidenceB });
  }
  for (const arr of result.values()) {
    arr.sort((a, b) => b.count - a.count);
  }

  cache.set(cacheKey(restaurantId), { data: result, expiresAt: Date.now() + CACHE_TTL_MS });
  return result;
}

function getFromCache(restaurantId) {
  const entry = cache.get(cacheKey(restaurantId));
  if (!entry || Date.now() > entry.expiresAt) return null;
  return entry.data;
}

/**
 * Returns top paired items for a given itemId with name, price, imageUrl, menuItemId.
 * Uses cache; builds cache if missing.
 */
export async function getTopPairings(restaurantId, itemId, limit = 3) {
  let map = getFromCache(restaurantId);
  if (!map) {
    map = await buildCooccurrenceMap(restaurantId);
  }
  const idStr = itemId?.toString?.() ?? itemId;
  const list = map.get(idStr);
  if (!list || list.length === 0) return [];

  const pairedIds = list.slice(0, limit).map((p) => p.pairedItemId);
  const menuItems = await MenuItem.find({
    restaurantId,
    _id: { $in: pairedIds },
    isAvailable: { $ne: false },
  })
    .select('_id name price imageUrl')
    .lean();

  const byId = new Map(menuItems.map((m) => [m._id.toString(), m]));
  const ordered = list.slice(0, limit).map((p) => {
    const item = byId.get(p.pairedItemId);
    if (!item) return null;
    return {
      menuItemId: item._id,
      name: item.name,
      price: item.price,
      imageUrl: item.imageUrl,
      _coCount: p.count,
    };
  });
  return ordered.filter(Boolean);
}

/**
 * Checkout suggestions: given cart item IDs, suggest items that pair with any of them,
 * excluding items already in cart. Returns merged list of top pairings (deduplicated, limit applied).
 */
export async function getCheckoutSuggestions(restaurantId, cartItemIds, limit = 6) {
  if (!cartItemIds || !Array.isArray(cartItemIds) || cartItemIds.length === 0) {
    return [];
  }
  const inCart = new Set(cartItemIds.map((id) => id?.toString?.() ?? id));
  let map = getFromCache(restaurantId);
  if (!map) {
    map = await buildCooccurrenceMap(restaurantId);
  }

  const scored = new Map();
  for (const id of inCart) {
    const list = map.get(id);
    if (!list) continue;
    for (const p of list) {
      if (inCart.has(p.pairedItemId)) continue;
      const current = scored.get(p.pairedItemId) || { pairedItemId: p.pairedItemId, count: 0 };
      current.count += p.count;
      scored.set(p.pairedItemId, current);
    }
  }
  const sorted = [...scored.values()].sort((a, b) => b.count - a.count).slice(0, limit);
  const pairedIds = sorted.map((s) => s.pairedItemId);
  if (pairedIds.length === 0) return [];

  const menuItems = await MenuItem.find({
    restaurantId,
    _id: { $in: pairedIds },
    isAvailable: { $ne: false },
  })
    .select('_id name price imageUrl')
    .lean();

  const byId = new Map(menuItems.map((m) => [m._id.toString(), m]));
  return sorted
    .map((s) => {
      const item = byId.get(s.pairedItemId);
      if (!item) return null;
      return {
        menuItemId: item._id,
        name: item.name,
        price: item.price,
        imageUrl: item.imageUrl,
        _coCount: s.count,
      };
    })
    .filter(Boolean);
}

export function shouldBuildForRestaurant(orderCount) {
  return orderCount >= MIN_ORDERS_FOR_CRON;
}

export function getCacheStats() {
  return { size: cache.size };
}
