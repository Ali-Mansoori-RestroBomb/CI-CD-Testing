import { renderLine, spokenDishName } from '../lines.js';

/**
 * Menu pre-render (F5, #173). A menu is finite, so every dish name the ack can
 * say is rendered when the store is switched on (and when a dish is added or
 * renamed) instead of the first time a captain says it — the first "paneer
 * tikka" of the night is then a cache hit, not a wait on Bulbul.
 *
 * The text warmed is produced by the same `draft_item_name` line the ack
 * speaks, so the cache keys cannot drift apart.
 *
 * This is the first thing to cut in the whole plan (#173): without it the first
 * use of a dish is slower, never broken. So it never throws, and it is never
 * awaited on a request path.
 */

/** Every distinct name clip the ack can ask for, for these dishes. */
export function menuPhrases(items = []) {
  const out = new Set();
  for (const item of items) {
    if (!item?.name) continue;
    const say = (label) => out.add(renderLine('draft_item_name', { name: spokenDishName(item.name, label) }).text);
    say(null);
    for (const v of item.priceVariants || []) {
      const label = v?.label || v?.key;
      if (label) say(label);
    }
  }
  return [...out];
}

/**
 * @param {{
 *   loadMenu: (restaurantId) => Promise<object[]>,
 *   isEnabled: (restaurantId) => Promise<boolean>,
 *   warm: (text: string) => Promise<'memory'|'stored'|'rendered'|'off'>,
 *   concurrency?: number,
 *   log?: (msg: string) => void,
 * }} deps
 */
export function makeMenuPrerender({ loadMenu, isEnabled, warm, concurrency = 3, log = (m) => console.log(m) }) {
  // `getItems` is called only once the store is known to be on the server draft:
  // most stores are not, and a menu read for each of them would be wasted.
  async function run(restaurantId, getItems) {
    const stats = { total: 0, memory: 0, stored: 0, rendered: 0, failed: 0, off: 0 };
    if (!(await isEnabled(restaurantId))) return { ...stats, skipped: true };
    const queue = menuPhrases(await getItems());
    stats.total = queue.length;
    let ttsOff = false;
    // A few at a time: a 300-dish menu must not fire 300 calls at Sarvam at once.
    const worker = async () => {
      while (queue.length && !ttsOff) {
        const text = queue.shift();
        try {
          const source = await warm(text);
          stats[source] = (stats[source] || 0) + 1;
          if (source === 'off') ttsOff = true; // no key: nothing else will render either
        } catch (err) {
          stats.failed += 1;
          log(`[chotu-prerender] ${restaurantId} "${text}" failed: ${err.message}`);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
    log(`[chotu-prerender] ${restaurantId}: ${stats.total} names — ${stats.rendered} rendered, ${stats.stored + stats.memory} cached, ${stats.failed} failed${ttsOff ? ', TTS off' : ''}`);
    return stats;
  }

  return {
    /** The whole menu: at store-enable time, or after a bulk import. */
    menu: (restaurantId) => run(restaurantId, () => loadMenu(restaurantId)),
    /** Just these dishes: one added or renamed from the menu page. */
    dishes: (restaurantId, items) => run(restaurantId, async () => items),
  };
}
