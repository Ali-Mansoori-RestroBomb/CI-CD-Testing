/**
 * The icons an owner can pick for a menu category in the customer app's
 * category row (flags.categoryIcons). Keys only — the drawings live in each
 * app (customer-pwa/src/components/menu/categoryIcons.jsx and
 * client/src/components/menu/categoryIcons.jsx), and a server test pins that
 * both apps draw exactly this set.
 *
 * A key, never markup: the server stores and validates a word from this list,
 * so nothing an owner submits is ever rendered as SVG.
 */
export const CATEGORY_ICON_KEYS = Object.freeze([
  'plate', 'thali', 'coffee', 'tea', 'juice', 'shake', 'mocktail', 'cold',
  'icecream', 'cake', 'pastry', 'breakfast', 'bread', 'sandwich', 'burger',
  'pizza', 'pasta', 'noodles', 'dumpling', 'rice', 'curry', 'soup', 'salad',
  'starters', 'fries', 'sizzler', 'chicken', 'fish', 'cheese',
]);

/** Stored `[{ category, icon }]` → `{ [category]: icon }`, dropping anything stale. */
export function toCategoryIconMap(rows) {
  const out = {};
  for (const r of Array.isArray(rows) ? rows : []) {
    if (r && typeof r.category === 'string' && CATEGORY_ICON_KEYS.includes(r.icon)) out[r.category] = r.icon;
  }
  return out;
}
