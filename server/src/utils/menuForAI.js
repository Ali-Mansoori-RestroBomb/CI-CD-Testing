import { createHash } from 'crypto';

const STOP_WORDS = new Set([
  'want', 'need', 'give', 'me', 'something', 'please', 'any', 'can', 'you',
  'suggest', 'looking', 'for', 'a', 'an', 'the', 'i', 'my',
]);

/**
 * Filter menu items before sending to AI: dietary, cart categories, keyword relevance, cap at 50.
 * @param {Array} items - Menu items (with isAvailable, category, name, description, isVeg, isJain, isVegan, avgRating)
 * @param {string} query - User message or mood label for keyword filter
 * @param {string} dietaryPref - 'jain' | 'vegan' | 'veg' | ''
 * @param {string[]} cartCategories - Categories already in cart (exclude for complementary suggestions)
 * @returns {Array} Filtered items, max 50, sorted by avgRating desc
 */
export function filterMenuForAI(items, query = '', dietaryPref = '', cartCategories = []) {
  let pool = items.filter((i) => i.isAvailable !== false);

  if (dietaryPref === 'jain') pool = pool.filter((i) => i.isJain);
  else if (dietaryPref === 'vegan') pool = pool.filter((i) => i.isVegan);
  else if (dietaryPref === 'veg') pool = pool.filter((i) => i.isVeg);

  if (cartCategories.length > 0) {
    const excluded = new Set(cartCategories.map((c) => c.toLowerCase()));
    const withoutCart = pool.filter((i) => !excluded.has((i.category || '').toLowerCase()));
    if (withoutCart.length >= 8) pool = withoutCart;
  }

  if (pool.length > 40 && query) {
    const q = query.toLowerCase();
    const keywords = q.split(/\s+/).filter((w) => w.length > 2 && !STOP_WORDS.has(w));
    if (keywords.length > 0) {
      const relevant = pool.filter((i) =>
        keywords.some(
          (k) =>
            (i.name || '').toLowerCase().includes(k) ||
            (i.category || '').toLowerCase().includes(k) ||
            (i.description || '').toLowerCase().includes(k)
        )
      );
      if (relevant.length >= 5) pool = relevant;
    }
  }

  if (pool.length > 50) {
    pool = pool
      .sort((a, b) => (b.avgRating || 0) - (a.avgRating || 0))
      .slice(0, 50);
  }

  return pool;
}

/**
 * Stable hash of menu content for cache keys (id+price+availability so sold-out changes invalidate cache).
 * @param {Array} items - Menu items with _id, price, isAvailable
 * @returns {string} First 8 chars of MD5 hex
 */
export function getMenuHash(items) {
  const content = items
    .map((i) => `${i._id}${i.price}${i.isAvailable ? 1 : 0}`)
    .sort()
    .join(',');
  return createHash('md5').update(content).digest('hex').slice(0, 8);
}
