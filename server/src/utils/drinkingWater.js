/**
 * Is this menu item plain drinking water (bottled / mineral / packaged)?
 *
 * Used to keep water out of the customer-facing bestseller list. Bottled water is
 * the most-ordered line at many outlets because nearly every table adds one, so it
 * topped the PWA's Bestseller strip and badge — the slot meant to show a customer
 * what the kitchen is good at.
 *
 * An ALLOW-LIST, not a substring test. `includes('water')` is wrong both ways on
 * real prod names: it would bury "Water Chestnut & Corn" (a dim sum), "Fresh Lime
 * Water" (a made drink) and every Watermelon item, while the actual water hides
 * behind "Water@10", "MIN. WATER" and the misspelt "Minarl Water". So: a name is
 * water only when it names water (or a water brand) AND every other word in it is
 * water vocabulary or a pack size. Any word outside that — lime, chestnut, corn,
 * coconut, rose, soda — makes it a dish or a different drink.
 *
 * The test pins every water-like name on prod as of 2026-11-27.
 */

/** Words that, on their own, mean the line is drinking water. */
const WATER_WORDS = new Set(['water', 'bisleri', 'kinley', 'aquafina']);

/** Words allowed alongside them without changing what the product is. */
const NEUTRAL_WORDS = new Set([
  'mineral', 'minarl', 'minral', 'min', 'packaged', 'drinking', 'bottle', 'bottled',
  'small', 'big', 'large', 'regular', 'normal', 'cold', 'chilled', 'room', 'temp',
  'half', 'full', 'ml', 'l', 'lt', 'ltr', 'ltrs', 'lit', 'litre', 'liter', 'litres', 'liters',
]);

/** A pack size or price tag on its own: 500, 1, 1.5, 500ml, 1l, 1ltr, 1lit … */
const SIZE_TOKEN = /^\d+(\.\d+)?(ml|l|lt|ltr|ltrs|lit|litre|liter|litres|liters)?$/;

/**
 * @param {string|null|undefined} name
 * @returns {boolean}
 */
export function isDrinkingWater(name) {
  if (typeof name !== 'string') return false;
  // Lowercase, and turn every non-alphanumeric into a separator so "Water@10",
  // "MIN. WATER", "Bisleri (Water)" and "Water 1lit" all split cleanly.
  const tokens = name.toLowerCase().split(/[^a-z0-9.]+/).map((t) => t.replace(/^\.+|\.+$/g, '')).filter(Boolean);
  if (tokens.length === 0) return false;
  if (!tokens.some((t) => WATER_WORDS.has(t))) return false;
  return tokens.every((t) => WATER_WORDS.has(t) || NEUTRAL_WORDS.has(t) || SIZE_TOKEN.test(t));
}
