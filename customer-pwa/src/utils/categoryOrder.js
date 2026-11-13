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
 * @param {string[]} keys          category names present on today's menu
 * @param {object}   opts
 * @param {string[]} [opts.ownerOrder]    settings.categoryOrder, if any
 * @param {string}   [opts.segment]       restaurant segment ('cafe', ...)
 * @param {(c: string) => number} [opts.cafePriority]  legacy cafe heuristic
 * @returns {string[]} a new array; `keys` is never mutated
 */
export function sortMenuCategories(keys, { ownerOrder, segment, cafePriority } = {}) {
  const list = [...(keys || [])];
  const owner = Array.isArray(ownerOrder) ? ownerOrder.filter((c) => typeof c === 'string') : [];

  if (owner.length > 0) {
    const rank = new Map(owner.map((c, i) => [c, i]));
    // Unplaced categories get a rank past every placed one, then fall back to
    // alphabetical so their order is at least stable and predictable.
    const rankOf = (c) => (rank.has(c) ? rank.get(c) : Number.MAX_SAFE_INTEGER);
    return list.sort((a, b) => rankOf(a) - rankOf(b) || a.localeCompare(b));
  }

  if (segment === 'cafe' && typeof cafePriority === 'function') {
    return list.sort((a, b) => cafePriority(a) - cafePriority(b));
  }

  return list.sort((a, b) => a.localeCompare(b));
}
