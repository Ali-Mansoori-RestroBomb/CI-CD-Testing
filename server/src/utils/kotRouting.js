/**
 * Category-wise KOT printer routing (#30).
 *
 * A kitchen with a starters section and a dessert counter wants each to receive
 * only its own lines, instead of one long ticket every chef has to scan.
 *
 * The owner maps CATEGORIES to printers, because that is how they already think
 * about the menu. `printerKey` matches the keys an agent registers in
 * `Restaurant.printAgents[].printerKeys`, so routing reuses the existing
 * multi-device plumbing rather than inventing a second one.
 *
 * Anything unmapped goes to the default 'kot' printer. That matters: a new
 * category must never silently fail to reach the kitchen just because nobody has
 * assigned it yet.
 */

export const DEFAULT_KOT_PRINTER = 'kot';

/**
 * Group KOT items by the printer they should go to.
 *
 * @param {object[]} items      KOT item snapshots, each optionally carrying `category`
 * @param {object} [routing]    { [category]: printerKey }
 * @returns {{ printerKey: string, items: object[] }[]} one entry per printer, stable order
 */
export function splitKotByPrinter(items, routing) {
  const list = Array.isArray(items) ? items : [];
  const map = routing && typeof routing === 'object' ? routing : {};

  // No mapping configured → one ticket, byte-identical to the old behaviour.
  // Every store that has not opted in must be completely unaffected.
  const hasRouting = Object.keys(map).some((k) => map[k]);
  if (!hasRouting) return list.length ? [{ printerKey: DEFAULT_KOT_PRINTER, items: list }] : [];

  const groups = new Map();
  for (const it of list) {
    const key = (it?.category && map[it.category]) || DEFAULT_KOT_PRINTER;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(it);
  }

  // Default printer first when present, so the main kitchen ticket prints before
  // the satellite stations — it is usually the one holding the order together.
  const keys = [...groups.keys()].sort((a, b) => {
    if (a === DEFAULT_KOT_PRINTER) return -1;
    if (b === DEFAULT_KOT_PRINTER) return 1;
    return a.localeCompare(b);
  });
  return keys.map((printerKey) => ({ printerKey, items: groups.get(printerKey) }));
}

/**
 * Normalise a routing map from settings — trims, drops blanks, caps size.
 * Used on save so a malformed client cannot write junk onto the restaurant doc.
 */
export function normaliseKotRouting(input) {
  if (!input || typeof input !== 'object') return {};
  const out = {};
  for (const [cat, key] of Object.entries(input)) {
    const c = String(cat || '').trim().slice(0, 80);
    const k = String(key || '').trim().slice(0, 40);
    // An empty printerKey means "unassign", so it is dropped rather than stored.
    if (c && k) out[c] = k;
    if (Object.keys(out).length >= 200) break;
  }
  return out;
}
