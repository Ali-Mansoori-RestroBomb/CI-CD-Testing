/**
 * KOT printer routing by KITCHEN STATION (#30).
 *
 * A kitchen with a tandoor and a dessert counter wants each to receive only its
 * own lines, instead of one long ticket every chef has to read past.
 *
 * Routing hangs off the stations the owner has ALREADY defined in
 * settings.kitchen.stations — `{ name, courseOrders[], chefCount }` — because a
 * station is exactly "the group of courses one section cooks". That gives
 * clubbing for free: "Main Course" already covers Main Course AND Rice/Bread/Dal,
 * so both print on one ticket without any extra mapping. Inventing a parallel
 * category→printer table would have been a second concept for the same idea.
 *
 * Courses alone are too blunt for a real menu — most cafe dishes are course 5,
 * so a course-only station cannot tell a latte from a sandwich. A station may
 * therefore also claim whole `categories` and individual `menuItemIds`. The
 * three are ADDITIVE: a station handles the union of what it ticks, and the most
 * specific claim wins — a named dish, then a category, then a course.
 *
 * An item resolves to a station the same way the KDS does (see waveProgress.js);
 * an explicit `stationName` on the item sits between category and course.
 *
 * `printerKey` matches the keys an agent registers in
 * Restaurant.printAgents[].printerKeys, so this reuses the existing multi-device
 * plumbing rather than a parallel one.
 */

export const DEFAULT_KOT_PRINTER = 'kot';

/**
 * Which station an item belongs to.
 * @param {object} item      needs menuItemId / category / stationName / courseOrder
 * @param {object[]} stations settings.kitchen.stations
 * @returns {object|null} the matching station
 */
export function stationForItem(item, stations) {
  const list = Array.isArray(stations) ? stations : [];
  if (!list.length) return null;

  // A station that names this exact dish is the most specific claim there is,
  // so it wins over everything else. Compared as strings: the ids arrive from a
  // lean() as ObjectId on one side and often as a string on the other, and a raw
  // === between those never matches — silently, which is the failure mode this
  // whole module exists to avoid.
  const menuItemId = item?.menuItemId != null ? String(item.menuItemId) : '';
  if (menuItemId) {
    const byDish = list.find((s) => Array.isArray(s.menuItemIds)
      && s.menuItemIds.some((m) => m != null && String(m) === menuItemId));
    if (byDish) return byDish;
  }

  // Then the item's category. A course is a blunt instrument on a real menu —
  // most cafe dishes are course 5, so a course cannot tell a latte from a
  // sandwich — and this is the layer that can. Matched on the exact stored name;
  // renaming a category in the menu drifts it, the same way renaming a station
  // drifts its printerKey.
  const category = item?.category ? String(item.category) : '';
  if (category) {
    const byCategory = list.find((s) => Array.isArray(s.categories) && s.categories.includes(category));
    if (byCategory) return byCategory;
  }

  // An explicit per-item station wins — same precedence the KDS uses.
  if (item?.stationName) {
    const byName = list.find((s) => s.name === item.stationName);
    if (byName) return byName;
  }
  const co = Number(item?.courseOrder);
  if (!Number.isFinite(co)) return null;
  return list.find((s) => Array.isArray(s.courseOrders) && s.courseOrders.includes(co)) || null;
}

/**
 * Group KOT items by the printer their station uses.
 *
 * Items whose station has no printer — or that match no station at all — go to
 * the fallback ticket. That matters: a dish must never silently fail to reach
 * the kitchen because nobody assigned its course, category or name yet.
 *
 * @param {object[]} items      KOT item snapshots carrying stationName / category / courseOrder
 * @param {object[]} stations   settings.kitchen.stations, each optionally with printerKey
 * @param {string} [fallbackKey] where unclaimed lines go. Defaults to the main kitchen
 *   ticket; a service area passes its own printer so a hall counter receives its own
 *   leftovers instead of the kitchen's (see utils/areaPrinters.js).
 */
export function splitKotByPrinter(items, stations, fallbackKey = DEFAULT_KOT_PRINTER) {
  const list = Array.isArray(items) ? items : [];
  const stationList = Array.isArray(stations) ? stations : [];
  // A blank key would address a printer nobody owns — treat it as unset.
  const fallback = (typeof fallbackKey === 'string' && fallbackKey.trim()) || DEFAULT_KOT_PRINTER;

  const routed = stationList.filter((s) => s?.printerKey);
  if (!routed.length) {
    return list.length ? [{ printerKey: fallback, stationName: null, items: list }] : [];
  }

  const groups = new Map();
  for (const it of list) {
    const station = stationForItem(it, stationList);
    const key = station?.printerKey || fallback;
    if (!groups.has(key)) {
      // Label the group by looking up whichever station OWNS this printerKey —
      // never by whichever item happened to create the group first. Deriving
      // the label from the current item made it order-dependent: reordering
      // the input lines could hand the group's first slot to an item whose own
      // station has no printerKey (routed here only as the fallback), leaving
      // the header blank even though a station DOES own this key.
      groups.set(key, {
        stationName: stationList.find((s) => s.printerKey === key)?.name || null,
        items: [],
      });
    }
    groups.get(key).items.push(it);
  }

  // Fallback ticket first — it is usually the one holding the order together.
  const keys = [...groups.keys()].sort((a, b) => {
    if (a === fallback) return -1;
    if (b === fallback) return 1;
    return a.localeCompare(b);
  });
  return keys.map((printerKey) => ({ printerKey, ...groups.get(printerKey) }));
}

/**
 * Give some printers a FULL copy of the order, on top of the station split.
 *
 * A hall counter and the main kitchen each want the whole ticket, not the slice
 * left over once the stations took theirs. So a farshan line prints twice — once
 * inside the kitchen's full list, once on the farshan station's own slip. That
 * duplication is the point, which is why this is a separate step: splitKotByPrinter
 * guarantees every line lands in exactly one group, and that guarantee is worth
 * keeping intact rather than riddling with exceptions.
 *
 * The fallback ticket is dropped when copies exist. The copies already carry every
 * line, so the leftover slip would be a duplicate of a duplicate.
 *
 * A copy key that collides with a station's key wins: one printer gets one ticket,
 * and the copy is the fuller list of the two.
 *
 * @param {object[]} groups   output of splitKotByPrinter
 * @param {object[]} allItems every line on the order
 * @param {{ copyKeys?: string[], fallbackKey?: string }} opts
 * @returns {{ printerKey: string, stationName: string|null, items: object[] }[]}
 */
export function applyKotCopies(groups, allItems, opts = {}) {
  const keys = [...new Set(
    (Array.isArray(opts.copyKeys) ? opts.copyKeys : [])
      .map((k) => (typeof k === 'string' ? k.trim() : ''))
      .filter(Boolean),
  )];
  if (!keys.length) return groups;

  const items = Array.isArray(allItems) ? allItems : [];
  if (!items.length) return groups;

  const fallback = (typeof opts.fallbackKey === 'string' && opts.fallbackKey.trim()) || DEFAULT_KOT_PRINTER;
  const kept = groups.filter((g) => g.printerKey !== fallback && !keys.includes(g.printerKey));
  const copies = keys.map((printerKey) => ({ printerKey, stationName: null, items }));
  return [...copies, ...kept];
}
