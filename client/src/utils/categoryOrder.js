/**
 * Menu category display order (#12, requested by Luscious).
 *
 * Default is alphabetical. An owner can override it by dragging, and the result
 * is stored as `settings.categoryOrder` — a plain list of category names.
 *
 * Deliberately a name list rather than a numeric sortOrder per category: menu
 * categories are plain strings on MenuItem with no collection of their own, so
 * there is nothing to hang a number off. A name list also degrades gracefully —
 * rename or delete a category and it simply drops out of the ordering instead of
 * leaving a dangling index.
 */

/**
 * Sort categories for display.
 *
 * Any category present in `saved` comes first, in that exact order. Anything
 * else — a newly added category, or one the owner has never arranged — follows
 * alphabetically. That means a new dish's category appears predictably at the
 * bottom rather than vanishing or jumping to an arbitrary slot.
 *
 * @param {string[]} categories categories actually present on the menu
 * @param {string[]} [saved]    owner's arrangement, from settings.categoryOrder
 * @returns {string[]}
 */
export function orderCategories(categories, saved) {
  const present = [...new Set((categories || []).filter(Boolean))];
  const order = Array.isArray(saved) ? saved : [];

  const ranked = order.filter((c) => present.includes(c));
  const rest = present
    .filter((c) => !ranked.includes(c))
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));

  return [...ranked, ...rest];
}

/**
 * Move an item within a list, returning a new array.
 * Used by the drag-to-arrange rail.
 */
export function moveInList(list, from, to) {
  const out = [...(list || [])];
  if (from === to || from < 0 || to < 0 || from >= out.length || to >= out.length) return out;
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item);
  return out;
}
