/**
 * B8.1 (#217) — which screen a note belongs on.
 *
 * Pure. C6 says there is ONE note type; a strip is that note rendered small,
 * on the one screen where the thing it is about can be acted on. A stock note
 * belongs over the inventory table, not over the sales report, because that is
 * where you would do something about it.
 *
 * A note may name its screen outright (B9's sources do). When it does not, the
 * topic decides — the topic vocabulary already describes what the note is
 * about, so a note written before B8 existed still finds its screen.
 *
 * A topic with no screen here is not a mistake. Wages and staff notes belong
 * to Team and HR, which are not among the five screens B8.2 wires; those notes
 * live in the notebook and on WhatsApp, and show no strip anywhere.
 */

/** The only screens a strip may target. B8.2 (#218) wires exactly these. */
export const SCREENS = Object.freeze(['reports', 'inventory', 'cash', 'menu', 'tables']);

export const isScreen = (s) => typeof s === 'string' && SCREENS.includes(s);

/** topic -> screen, for a note that did not name one. */
export const TOPIC_SCREEN = Object.freeze({
  sales: 'reports',
  money: 'reports',
  walkaway: 'reports',
  review_radar: 'reports',
  leak_watch: 'reports',
  stock: 'inventory',
  cash: 'cash',
  bill: 'cash',
  menu: 'menu',
  tables: 'tables',
  wait: 'tables',
  orders: 'tables',
});

/** Every topic that lands on `screen`, for building a query. */
export function topicsFor(screen) {
  return Object.keys(TOPIC_SCREEN).filter((t) => TOPIC_SCREEN[t] === screen);
}

/**
 * @returns {string|null} the screen this note belongs on, or null for a note
 *   that belongs on none of the five.
 */
export function screenOf(note) {
  if (isScreen(note?.screen)) return note.screen;
  // A note naming a screen we do not wire is not quietly re-filed by topic:
  // whoever wrote it said where it goes, and the answer is "nowhere here".
  if (note?.screen) return null;
  return TOPIC_SCREEN[note?.topic] ?? null;
}
