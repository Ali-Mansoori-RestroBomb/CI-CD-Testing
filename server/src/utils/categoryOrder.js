/**
 * Menu category display order (#12) — server side.
 *
 * Mirrors client/src/utils/categoryOrder.js. The two cannot share a module
 * across the server/client boundary, so the rule is duplicated and both sides
 * carry matching tests. Change one, change both.
 *
 * Restaurant-facing only. The customer PWA deliberately keeps its own ordering —
 * this setting is the owner arranging their own tills, not the guest menu.
 */

/**
 * Any category present in `saved` comes first, in that exact order; the rest
 * follow alphabetically. Categories in `saved` that no longer exist are dropped,
 * so renaming or deleting one cannot leave a hole.
 *
 * @param {string[]} categories categories actually present on the menu
 * @param {string[]} [saved]    settings.categoryOrder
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
