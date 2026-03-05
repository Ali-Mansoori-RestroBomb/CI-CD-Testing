import MenuItem from '../models/MenuItem.js';
import { getBestsellerOrderCounts } from '../utils/bestsellerCounts.js';
import { getCurrentMinutesInTz } from '../utils/serviceSlots.js';

const DEVANAGARI_REGEX = /[\u0900-\u097F]/;

function categoryMatches(cat, keywords) {
  if (!cat || typeof cat !== 'string') return false;
  const c = cat.toLowerCase();
  return keywords.some((k) => c.includes(k));
}

/**
 * Apply dietary filter to items (same logic as filterMenuForAI).
 */
function applyDietaryFilter(items, dietaryPref) {
  let pool = items.filter((i) => i.isAvailable !== false);
  if (dietaryPref === 'jain') pool = pool.filter((i) => i.isJain);
  else if (dietaryPref === 'vegan') pool = pool.filter((i) => i.isVegan);
  else if (dietaryPref === 'veg') pool = pool.filter((i) => i.isVeg);
  return pool;
}

/**
 * Score items for text-search / bestseller fallback (reuse smartMenuSearch patterns).
 */
function scoreItems(items, query, orderCountByItem, cartCategories, tz) {
  const currentMinutes = getCurrentMinutesInTz(tz || 'Asia/Kolkata');
  const isMorning = currentMinutes >= 5 * 60 && currentMinutes < 11 * 60;
  const isEvening = currentMinutes >= 17 * 60 || currentMinutes < 22 * 60;
  const cartSet = new Set((cartCategories || []).map((c) => c.toLowerCase()));

  const q = (query || '').toLowerCase();
  const queryTerms = q ? q.split(/\s+/).filter((w) => w.length > 1) : [];

  return items.map((item) => {
    let score = 0;
    const name = (item.name || '').toLowerCase();
    const desc = (item.description || '').toLowerCase();
    const cat = (item.category || '').toLowerCase();

    if (queryTerms.length > 0) {
      for (const term of queryTerms) {
        if (name.startsWith(term)) score += 10;
        else if (name.includes(term)) score += 5;
        if (desc.includes(term)) score += 2;
      }
    }
    if (orderCountByItem.has(item._id?.toString?.() ?? item._id)) score += 3;
    if ((item.avgRating || 0) > 4.0) score += 2;
    if (item.isTodaysSpecial) score += 3;
    if (isMorning && categoryMatches(item.category, ['breakfast', 'tea', 'coffee', 'beverage'])) score += 2;
    if (isEvening && categoryMatches(item.category, ['dessert', 'sweet', 'beverage', 'drink'])) score += 2;
    if (cartSet.size > 0 && item.category && !cartSet.has(cat)) score += 3;
    return { item, score };
  });
}

/**
 * Intent-aware chat fallback when Claude is unavailable. Returns { reply, suggestedItemIds, intent? }.
 */
export async function intelligentChatFallback({
  restaurantId,
  message,
  items,
  dietaryPref = '',
  cartNames = [],
  cartCategories = [],
  moodContext = '',
  restaurant = {},
}) {
  const normalized = (message || '').toLowerCase().trim().replace(/\s+/g, ' ').slice(0, 500);
  const isHindi = DEVANAGARI_REGEX.test(message || '');
  let pool = applyDietaryFilter(items || [], dietaryPref);
  const idStr = (item) => (item._id?.toString ? item._id.toString() : String(item._id));
  const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';

  const orderCountByItem = await getBestsellerOrderCounts(restaurantId);

  // --- place_order ---
  const placeOrderPhrases = ['place order', 'order now', 'ready to order', 'order karo', 'bhej do', 'place the order', 'send the order'];
  if (placeOrderPhrases.some((p) => normalized.includes(p))) {
    const reply = isHindi ? 'Bilkul! Main order laga deta hoon.' : 'Sure! Let me place that for you.';
    return { reply, suggestedItemIds: [], intent: 'place_order' };
  }

  // --- item_inquiry: message contains a menu item name (fuzzy substring) ---
  let matchedByName = pool.filter((i) => {
    const name = (i.name || '').toLowerCase();
    return name.length >= 2 && normalized.includes(name);
  });
  if (matchedByName.length === 0) {
    const words = normalized.split(/\s+/).filter((w) => w.length >= 3);
    matchedByName = pool.filter((i) => {
      const name = (i.name || '').toLowerCase();
      return words.some((w) => name.includes(w));
    });
  }
  if (matchedByName.length >= 1 && matchedByName.length <= 5) {
    const item = matchedByName[0];
    const parts = [];
    if (item.description) parts.push(item.description);
    if (item.ingredients) parts.push(`Ingredients: ${item.ingredients}`);
    if (item.spiceLevel && item.spiceLevel !== 'none') parts.push(`Spice level: ${item.spiceLevel}`);
    const reply = isHindi
      ? `${item.name} — ${parts.join(' ')}`
      : `${item.name}: ${parts.length ? parts.join(' ') : 'A great choice.'}`;
    const suggestedIds = matchedByName.slice(0, 5).map((i) => idStr(i));
    return {
      reply,
      suggestedItemIds: suggestedIds,
      intent: 'item_inquiry',
    };
  }

  // --- spicy ---
  const spicyTriggers = ['spicy', 'teekha', 'mirchi', 'hot', 'मसालेदार', 'तीखा'];
  if (spicyTriggers.some((t) => normalized.includes(t))) {
    const spicyPool = pool.filter((i) => (i.spiceLevel || '').toLowerCase() === 'hot' || (i.spiceLevel || '').toLowerCase() === 'medium');
    const candidates = spicyPool.length > 0 ? spicyPool : pool;
    const scored = scoreItems(candidates, normalized, orderCountByItem, cartCategories, tz);
    scored.sort((a, b) => b.score - a.score);
    const suggestedItemIds = scored.slice(0, 10).map((s) => idStr(s.item));
    const reply = isHindi ? 'Yeh rahe kuch teekhe dishes.' : 'Here are some dishes with a kick.';
    return { reply, suggestedItemIds, intent: 'spicy' };
  }

  // --- sweet/dessert ---
  const sweetTriggers = ['sweet', 'dessert', 'meetha', 'mithai', 'मीठा', 'मिठाई'];
  if (sweetTriggers.some((t) => normalized.includes(t))) {
    const sweetPool = pool.filter((i) => categoryMatches(i.category, ['dessert', 'sweet', 'ice cream', 'mithai', 'meetha']));
    const candidates = sweetPool.length > 0 ? sweetPool : pool;
    const scored = scoreItems(candidates, normalized, orderCountByItem, cartCategories, tz);
    scored.sort((a, b) => b.score - a.score);
    const suggestedItemIds = scored.slice(0, 10).map((s) => idStr(s.item));
    const reply = isHindi ? 'Yeh rahe kuch meethi dishes.' : 'Here are some sweet options.';
    return { reply, suggestedItemIds, intent: 'sweet' };
  }

  // --- light/healthy ---
  const lightTriggers = ['light', 'halka', 'healthy', 'salad', 'soup', 'हल्का', 'सलाद'];
  if (lightTriggers.some((t) => normalized.includes(t))) {
    const lightPool = pool.filter((i) => {
      const cat = (i.category || '').toLowerCase();
      const desc = (i.description || '').toLowerCase();
      return categoryMatches(i.category, ['salad', 'soup', 'starter', 'light']) || desc.includes('light') || desc.includes('fresh');
    });
    const candidates = lightPool.length > 0 ? lightPool : pool;
    const scored = scoreItems(candidates, normalized, orderCountByItem, cartCategories, tz);
    scored.sort((a, b) => b.score - a.score);
    const suggestedItemIds = scored.slice(0, 10).map((s) => idStr(s.item));
    const reply = isHindi ? 'Yeh rahe halke/healthy options.' : 'Here are some light options.';
    return { reply, suggestedItemIds, intent: 'light' };
  }

  // --- sharing ---
  const sharingTriggers = ['share', 'sharing', 'sabke liye', 'साझा'];
  if (sharingTriggers.some((t) => normalized.includes(t))) {
    const starterPool = pool.filter((i) => categoryMatches(i.category, ['starter', 'appetizer', 'snack']));
    const candidates = starterPool.length > 0 ? starterPool : pool;
    const scored = scoreItems(candidates, normalized, orderCountByItem, cartCategories, tz);
    scored.sort((a, b) => {
      const countA = orderCountByItem.get(idStr(a.item)) || 0;
      const countB = orderCountByItem.get(idStr(b.item)) || 0;
      if (countB !== countA) return countB - countA;
      return b.score - a.score;
    });
    const suggestedItemIds = scored.slice(0, 10).map((s) => idStr(s.item));
    const reply = isHindi ? 'Yeh rahe sharing ke liye achhe options.' : 'Here are some great options for sharing.';
    return { reply, suggestedItemIds, intent: 'sharing' };
  }

  // --- bestseller ---
  const bestTriggers = ['best', 'popular', 'famous', 'top', 'sabse accha', 'सबसे अच्छा', 'पॉपुलर'];
  if (bestTriggers.some((t) => normalized.includes(t))) {
    const scored = scoreItems(pool, normalized, orderCountByItem, cartCategories, tz);
    scored.sort((a, b) => {
      const countA = orderCountByItem.get(idStr(a.item)) || 0;
      const countB = orderCountByItem.get(idStr(b.item)) || 0;
      if (countB !== countA) return countB - countA;
      return b.score - a.score;
    });
    const suggestedItemIds = scored.slice(0, 10).map((s) => idStr(s.item));
    const reply = isHindi ? 'Yeh rahe kuch popular dishes.' : 'Here are some of our most popular dishes.';
    return { reply, suggestedItemIds, intent: 'bestseller' };
  }

  // --- budget ---
  const budgetTriggers = ['cheap', 'budget', 'sasta', 'सस्ता'];
  const underMatch = normalized.match(/under\s*(\d+)/);
  const maxPrice = underMatch ? parseInt(underMatch[1], 10) : null;
  if (budgetTriggers.some((t) => normalized.includes(t)) || underMatch) {
    let budgetPool = [...pool];
    if (maxPrice != null) budgetPool = budgetPool.filter((i) => (i.price || 0) <= maxPrice);
    budgetPool.sort((a, b) => (a.price || 0) - (b.price || 0));
    const suggestedItemIds = budgetPool.slice(0, 10).map((i) => idStr(i));
    const reply = isHindi
      ? maxPrice ? `Yeh rahe ₹${maxPrice} ke andar options.` : 'Yeh rahe budget-friendly options.'
      : maxPrice ? `Here are some options under ₹${maxPrice}.` : 'Here are some budget-friendly options.';
    return { reply, suggestedItemIds, intent: 'budget' };
  }

  // --- veg_query (only when not already filtered by dietaryPref) ---
  const vegTriggers = ['veg', 'vegetarian', 'shakahari', 'वेज', 'शाकाहारी'];
  if (!dietaryPref && vegTriggers.some((t) => normalized.includes(t))) {
    const vegPool = pool.filter((i) => i.isVeg === true);
    const candidates = vegPool.length > 0 ? vegPool : pool;
    const scored = scoreItems(candidates, normalized, orderCountByItem, cartCategories, tz);
    scored.sort((a, b) => b.score - a.score);
    const suggestedItemIds = scored.slice(0, 10).map((s) => idStr(s.item));
    const reply = isHindi ? 'Yeh rahe veg options.' : 'Here are some vegetarian options.';
    return { reply, suggestedItemIds, intent: 'veg_query' };
  }

  // --- default: text search + bestseller fallback ---
  const scored = scoreItems(pool, normalized, orderCountByItem, cartCategories, tz);
  scored.sort((a, b) => b.score - a.score);
  const suggestedItemIds = scored.filter((s) => s.score > 0).slice(0, 10).map((s) => idStr(s.item));
  const fallbackIds = scored.slice(0, 10).map((s) => idStr(s.item));
  const ids = suggestedItemIds.length > 0 ? suggestedItemIds : fallbackIds;
  const reply = isHindi ? 'Yeh rahe kuch suggestions.' : 'Here are some suggestions for you.';
  return { reply, suggestedItemIds: ids };
}

/**
 * Returns top-rated available items matching dietary preference. Zero API cost.
 * Used when AI budget is exhausted or API unavailable.
 */
export async function heuristicMoodSuggestions(restaurantId, dietaryPref = '') {
  const filter = { restaurantId, isAvailable: true };
  if (dietaryPref === 'veg') filter.isVeg = true;
  if (dietaryPref === 'jain') filter.isJain = true;
  if (dietaryPref === 'vegan') filter.isVegan = true;

  const items = await MenuItem.find(filter)
    .sort({ avgRating: -1, reviewCount: -1 })
    .limit(4)
    .select('_id name price imageUrl avgRating')
    .lean();

  return items.map((i) => ({
    menuItemId: i._id,
    name: i.name,
    price: i.price,
    imageUrl: i.imageUrl,
    reason: `Loved by our guests — rated ${(i.avgRating || 0).toFixed(1)}/5`,
  }));
}

/**
 * Returns a simple recommendation response for menu chat fallback.
 */
export async function heuristicChatResponse(restaurantId, message, dietaryPref = '') {
  const suggestions = await heuristicMoodSuggestions(restaurantId, dietaryPref);
  return {
    reply: "Here are some of our most popular dishes today:",
    suggestedItemIds: suggestions.map((s) => s.menuItemId.toString()),
    fromCache: true,
  };
}
