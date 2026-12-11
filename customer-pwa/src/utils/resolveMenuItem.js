/**
 * Turn whatever a "+ Add" button hands to addToCart into the menu item it names.
 *
 * Menu cards pass the full menu item ({ _id, priceVariants, variantType, … }), but
 * the upsell endpoints (/upsell/pairings, /upsell/checkout) answer with
 * { menuItemId, name, price } and no _id. addToCart read only `_id`, so a dish
 * added from "Goes well with" or "One more thing?" became a cart line with
 * menuItemId: undefined, and the server rejected the whole order with
 * "Each item must reference a menu item." (#310).
 *
 * Resolving to the full menu item also brings back the variant data the
 * suggestion lacks, so an AC/Non-AC (zone) dish is priced for the table.
 *
 * @param {object|null|undefined} item  a menu item or a suggestion-shaped object
 * @param {Array<object>} [menuItems]   the loaded menu's items
 * @returns {object|null} the menu item; the given item with `_id` filled in when
 *   the menu does not have it; or null when it names no item at all.
 */
export function resolveMenuItem(item, menuItems) {
  if (!item) return null;
  const rawId = item._id ?? item.menuItemId;
  if (rawId == null || rawId === '') return null;
  const id = String(rawId);
  const full = (menuItems || []).find((m) => m?._id != null && String(m._id) === id);
  if (full) return full;
  return item._id != null ? item : { ...item, _id: rawId };
}
