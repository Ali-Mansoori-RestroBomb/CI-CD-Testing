// client/src/pages/owner/spotmap/pinnedBestsellers.js
//
// Which dishes Super Flash pins above the first category.
//
// The list itself is NOT computed here and is not new: `startFrequentItemsCron`
// (cron.service.js, 00:30 IST) writes `settings.frequentItemIds` — the top six
// menu items by quantity over the last seven days — and useSpotMapData already
// fetches them from GET /restaurants/me/frequent-items. This module only
// decides what survives into the pinned block.
//
// THE TRAP THIS EXISTS TO AVOID: useSpotMapData does
// `setFavorites(fav.length ? fav : menuItems)`, so an EMPTY frequent-items list
// arrives downstream as the entire menu. Pinning that would put all 51 dishes
// above the first category header — the opposite of the feature. So the caller
// passes the raw id list, never the resolved `favorites` array, and an empty
// list pins nothing.

/**
 * Below this, there is no section — two tiles under a "Best sellers" heading
 * reads as a bug, and a counter with that little history is better served by
 * the plain category order.
 */
export const MIN_PINNED = 3;

/**
 * @param {Array<object>} menu  the live menu rows (price, availability, options)
 * @param {Array<string|object>} frequentItemIds  settings.frequentItemIds, most-sold first
 * @returns {Array<object>} menu rows to pin, in the cron's order; [] when there is no section
 */
export function pinnedBestsellers(menu, frequentItemIds) {
  const ids = Array.isArray(frequentItemIds) ? frequentItemIds : [];
  if (ids.length === 0) return [];

  // Resolve against the LIVE menu rather than trusting the favourites payload:
  // /frequent-items ships a narrower projection, so a row taken from it can
  // carry a stale price and miss the fields the picker needs. Same reasoning as
  // OrderScreen's `favoritesFull` (OrderScreen.jsx:386).
  const byId = new Map((menu || []).map((m) => [String(m._id), m]));

  const seen = new Set();
  const out = [];
  for (const raw of ids) {
    const id = String(raw ?? '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const item = byId.get(id);
    // A deleted dish, or one that is sold out right now: pinning either gives
    // the busiest spot on the screen to a tile nobody can tap.
    if (!item || item.isAvailable === false) continue;
    out.push(item);
  }

  return out.length >= MIN_PINNED ? out : [];
}
