import MenuItem from '../models/MenuItem.js';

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
