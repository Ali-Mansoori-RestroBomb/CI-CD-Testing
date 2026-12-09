/**
 * What order the customer sees the menu's categories in.
 *
 * The outlet's own arrangement wins over any built-in guess. A cafe menu reads
 * in a deliberate sequence — breakfast, then soups, then mains, drinks last —
 * and no generic rule reproduces it: La Tinns had 31 categories shuffled by the
 * cafe heuristic until they asked for their own order (2026-11-13). The owner
 * already arranges them in the dashboard (`settings.categoryOrder`); this is
 * what finally makes the customer app honour it.
 *
 * A category the owner has not placed is NOT dropped — it sorts after the
 * placed ones, alphabetically among its peers. A dish added this morning must
 * still be orderable this morning, before anyone has touched the arrangement.
 *
 * With no owner order the built-in `priority` runs EXACTLY as it did before
 * this function existed — same comparator, no alphabetical tiebreak. Every
 * outlet that has not arranged its menu must see no change at all, and sort is
 * stable, so equal priorities keep the order they arrived in.
 *
 * @param {string[]} keys  category names present on today's menu
 * @param {object}   opts
 * @param {string[]} [opts.ownerOrder]   settings.categoryOrder, if any
 * @param {(c: string) => number} [opts.priority]  the built-in heuristic to
 *   fall back on (cafe or general) — omitted, categories sort alphabetically
 * @returns {string[]} a new array; `keys` is never mutated
 */
export function sortMenuCategories(keys, { ownerOrder, priority } = {}) {
  const list = [...(keys || [])];
  const owner = Array.isArray(ownerOrder) ? ownerOrder.filter((c) => typeof c === 'string') : [];

  if (owner.length > 0) {
    const rank = new Map(owner.map((c, i) => [c, i]));
    // Unplaced categories get a rank past every placed one, then fall back to
    // alphabetical so their order is at least stable and predictable.
    const rankOf = (c) => (rank.has(c) ? rank.get(c) : Number.MAX_SAFE_INTEGER);
    return list.sort((a, b) => rankOf(a) - rankOf(b) || a.localeCompare(b));
  }

  if (typeof priority === 'function') {
    return list.sort((a, b) => priority(a) - priority(b));
  }

  return list.sort((a, b) => a.localeCompare(b));
}
