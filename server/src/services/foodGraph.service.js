import {
  CATEGORY_TYPES,
  CATEGORY_NAME_MAP,
  UNIVERSAL_PAIRINGS,
  SEGMENT_PAIRING_WEIGHTS,
} from '../data/foodGraph.js';

/**
 * Detect the food-graph categoryType for a menu item using three signals:
 *  1. item.category keyword → CATEGORY_NAME_MAP  (confidence 0.9)
 *  2. item.name keyword    → CATEGORY_TYPES      (confidence 0.7)
 *  3. item.courseOrder === 5 (beverages fallback)  (confidence 0.4)
 */
export function detectCategoryType(item) {
  if (!item) return { categoryType: null, confidence: 0 };

  // Signal 1 — category field
  if (item.category) {
    const catLower = item.category.toLowerCase().trim();
    for (const [keyword, categoryType] of Object.entries(CATEGORY_NAME_MAP)) {
      if (catLower === keyword || catLower.includes(keyword)) {
        return { categoryType, confidence: 0.9 };
      }
    }
  }

  // Signal 2 — item name keywords (try multi-word phrases first)
  if (item.name) {
    const nameLower = item.name.toLowerCase().trim();
    let bestMatch = null;

    for (const [categoryType, keywords] of Object.entries(CATEGORY_TYPES)) {
      for (const keyword of keywords) {
        if (nameLower.includes(keyword)) {
          if (!bestMatch || keyword.length > bestMatch.keyword.length) {
            bestMatch = { categoryType, keyword };
          }
        }
      }
    }
    if (bestMatch) {
      return { categoryType: bestMatch.categoryType, confidence: 0.7 };
    }
  }

  // Signal 3 — courseOrder fallback (5 = beverages in RestroBomb)
  if (item.courseOrder === 5) {
    return { categoryType: 'cold_beverage', confidence: 0.4 };
  }

  return { categoryType: null, confidence: 0 };
}

/**
 * Return food-graph–based pairing suggestions for a single trigger item.
 * @param {Object}   triggerItem   – { _id, name, category, courseOrder, price, imageUrl }
 * @param {Object[]} allMenuItems  – full available menu (lean docs)
 * @param {string|null} segment    – restaurant segment (cafe, qsr, etc.)
 * @param {number}   limit         – max items to return
 * @returns {Object[]} [{ menuItemId, name, price, imageUrl, pairingSource: 'food_graph' }]
 */
export function getFoodGraphPairings(triggerItem, allMenuItems, segment, limit = 3) {
  const { categoryType } = detectCategoryType(triggerItem);
  if (!categoryType) return [];

  const partnerTypes =
    SEGMENT_PAIRING_WEIGHTS[segment]?.[categoryType] ??
    UNIVERSAL_PAIRINGS[categoryType];
  if (!partnerTypes || partnerTypes.length === 0) return [];

  const triggerIdStr = String(triggerItem._id);
  const results = [];

  for (const partnerType of partnerTypes) {
    if (results.length >= limit) break;
    for (const item of allMenuItems) {
      if (results.length >= limit) break;
      if (String(item._id) === triggerIdStr) continue;
      if (results.some((r) => String(r.menuItemId) === String(item._id))) continue;

      const { categoryType: itemType } = detectCategoryType(item);
      if (itemType === partnerType) {
        results.push({
          menuItemId: item._id,
          name: item.name,
          price: item.price ?? item.priceVariants?.[0]?.price ?? 0,
          imageUrl: item.imageUrl || null,
          pairingSource: 'food_graph',
        });
      }
    }
  }

  return results;
}

/**
 * Return food-graph suggestions based on the entire cart (checkout flow).
 * Union partner types across all cart items, score by how many cart items want each type.
 * @param {Object[]} cartItems     – [{ _id, name, category, courseOrder }]
 * @param {Object[]} allMenuItems  – full available menu (lean docs)
 * @param {string|null} segment
 * @param {number}   limit
 * @returns {Object[]}
 */
export function getFoodGraphCheckoutSuggestions(cartItems, allMenuItems, segment, limit = 6) {
  if (!cartItems || cartItems.length === 0) return [];

  const cartIdSet = new Set(cartItems.map((c) => String(c._id)));

  // Tally how many cart items request each partner type
  const typeTally = {};
  for (const cartItem of cartItems) {
    const { categoryType } = detectCategoryType(cartItem);
    if (!categoryType) continue;
    const partnerTypes =
      SEGMENT_PAIRING_WEIGHTS[segment]?.[categoryType] ??
      UNIVERSAL_PAIRINGS[categoryType];
    if (!partnerTypes) continue;
    for (const pt of partnerTypes) {
      typeTally[pt] = (typeTally[pt] || 0) + 1;
    }
  }

  // Sort partner types by tally (most-demanded first)
  const sortedTypes = Object.entries(typeTally)
    .sort((a, b) => b[1] - a[1])
    .map(([type]) => type);

  const results = [];
  const seenIds = new Set();

  for (const partnerType of sortedTypes) {
    if (results.length >= limit) break;
    for (const item of allMenuItems) {
      if (results.length >= limit) break;
      const idStr = String(item._id);
      if (cartIdSet.has(idStr) || seenIds.has(idStr)) continue;

      const { categoryType: itemType } = detectCategoryType(item);
      if (itemType === partnerType) {
        seenIds.add(idStr);
        results.push({
          menuItemId: item._id,
          name: item.name,
          price: item.price ?? item.priceVariants?.[0]?.price ?? 0,
          imageUrl: item.imageUrl || null,
          pairingSource: 'food_graph',
        });
      }
    }
  }

  return results;
}
