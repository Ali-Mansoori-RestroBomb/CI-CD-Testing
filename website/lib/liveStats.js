/**
 * The live half of the site's headline numbers. The page is a static export, so
 * every figure is baked in at build time (data/stats.json); orders and bills
 * are then refreshed in the browser from GET /public/site-stats. Outlets are not
 * live — they carry a deliberate adjustment and change on rebuilds only.
 *
 * Pure helpers here (node-testable); the polling hook is components/site/useLiveStats.js.
 */

/** Stats that may be replaced by the live figure. */
export const LIVE_KEYS = ['ordersProcessed', 'billsGenerated'];

/** How often an open, visible tab re-asks. Matches the server's cache window. */
export const POLL_MS = 60 * 1000;

const isCount = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/**
 * Keep only well-formed counts from an API body. Anything else is dropped, so a
 * bad or partial response can never put NaN, a negative or a string on the page.
 */
export function parseLiveStats(body) {
  const out = {};
  for (const k of LIVE_KEYS) if (isCount(body?.[k])) out[k] = Math.floor(body[k]);
  return Object.keys(out).length ? out : null;
}

/** The number to show for one stat: the live figure when there is one, else the baked one. */
export function liveValue(stat, live) {
  const v = stat?.liveKey ? live?.[stat.liveKey] : undefined;
  return isCount(v) ? v : stat.value;
}
