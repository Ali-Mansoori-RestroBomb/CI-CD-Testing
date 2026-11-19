/**
 * The browser-print mirror of the server's printableVariant.
 *
 * AC / non-AC is a PRICE ZONE derived from the table, not something a customer
 * chose and not something the kitchen cooks differently. It must not appear on
 * a bill or a kitchen ticket. A real size (Half, Large) must.
 *
 * This duplicates server/src/services/printer.service.js's rule, deliberately
 * and minimally: the browser-print path builds its own markup in the page and
 * cannot import server code. Keep the two in step — if ZONE_VARIANT_KEYS gains
 * an entry there, it gains one here. The alternative, letting the same order
 * print differently depending on which printer mode a store happens to use, is
 * worse than the duplication.
 */
const ZONE_VARIANT_KEYS = new Set(['ac', 'non_ac']);

/** @param {{ variantKey?: string, variantLabel?: string }} it */
export function printableVariant(it) {
  if (!it?.variantLabel) return '';
  if (ZONE_VARIANT_KEYS.has(String(it.variantKey || '').toLowerCase())) return '';
  return it.variantLabel;
}
