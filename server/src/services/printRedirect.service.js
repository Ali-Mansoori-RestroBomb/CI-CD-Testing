/**
 * Printer reroutes — send a dead printer's tickets to a working one.
 *
 * Part of the failed-print alerts (flags.printFailureAlerts). Staff set a
 * redirect `fromKey → toKey` from the banner; while it is active, NEW jobs for
 * `fromKey` are queued to `toKey` (queuePrintJob calls `resolvePrinterRedirect`
 * — the one owner-approved printing-path change, 2026-09-19). It expires at the
 * end of the business day it was set in, or when staff tap Stop.
 *
 * Cost: queuePrintJob runs on every KOT and bill, so the lookup is cached
 * in-process per restaurant for 30 s — not a DB read per job. The redirect
 * endpoints invalidate the entry at once in the process that served them;
 * other cluster workers pick the change up within the TTL.
 *
 * Never blocks printing: a failed lookup resolves to the key that was asked for.
 */
import Restaurant from '../models/Restaurant.js';
import PrintJob from '../models/PrintJob.js';
import { businessWindow } from '../utils/businessWindow.js';
import { businessDayKey } from '../utils/analyticsPeriod.js';

const CACHE_TTL_MS = 30 * 1000;
/** Same "connected" rule as GET /restaurants/me/print-agent/status. */
export const AGENT_STALE_MS = 90 * 1000;
/** A target must have printed its most recent job within this window. */
export const TARGET_RECENT_MS = 30 * 60 * 1000;

/** rid → { flag: boolean, redirects: [], at: number } */
const cache = new Map();

/** Forget one restaurant's cached redirects (or every restaurant's, with no argument). */
export function invalidateRedirectCache(restaurantId) {
  if (restaurantId === undefined) cache.clear();
  else cache.delete(String(restaurantId));
}

/** The redirects that are in force at `now`. */
export function activeRedirects(list, now = Date.now()) {
  return (list || []).filter((r) => r?.fromKey && r?.toKey && new Date(r.expiresAt).getTime() > now);
}

/** A redirect as the API and socket events carry it. */
export function publicRedirect(r) {
  return {
    fromKey: r.fromKey,
    toKey: r.toKey,
    setAt: r.setAt || null,
    expiresAt: r.expiresAt,
    setBy: r.setBy ? String(r.setBy) : null,
  };
}

async function loadState(restaurantId) {
  const key = String(restaurantId);
  const hit = cache.get(key);
  const now = Date.now();
  if (hit && now - hit.at < CACHE_TTL_MS) return hit;
  const doc = await Restaurant.findById(restaurantId).select('flags.printFailureAlerts printRedirects').lean();
  const state = {
    flag: doc?.flags?.printFailureAlerts === true,
    redirects: Array.isArray(doc?.printRedirects) ? doc.printRedirects : [],
    at: now,
  };
  cache.set(key, state);
  return state;
}

/**
 * Where should a job for `printerKey` go right now?
 *
 * @returns {Promise<{ printerKey: string, redirectedFrom?: string }>}
 *   `redirectedFrom` is set only when an active redirect applied.
 */
export async function resolvePrinterRedirect(restaurantId, printerKey) {
  try {
    if (!restaurantId) return { printerKey };
    const state = await loadState(restaurantId);
    if (!state.flag || !state.redirects.length) return { printerKey };
    const r = activeRedirects(state.redirects).find((x) => x.fromKey === printerKey);
    if (!r) return { printerKey };
    return { printerKey: r.toKey, redirectedFrom: printerKey };
  } catch (err) {
    console.error('[printRedirect] lookup failed, printing to the requested key:', err.message);
    return { printerKey };
  }
}

/**
 * The instant the restaurant's current business day ends — its timezone and
 * `settings.businessDayStart`, via the same helpers every report uses.
 */
export function endOfBusinessDay(restaurant, now = new Date()) {
  const { tz, offset } = businessWindow(restaurant);
  const day = businessDayKey(now, tz, offset);
  return businessWindow(restaurant, day, day).end;
}

/**
 * Printers staff may send `fromKey`'s tickets to right now:
 *   - held by a paired agent that is connected (lastSeenAt within 90 s), and
 *   - whose most recent job in the last 30 minutes PRINTED, and
 *   - that is not `fromKey`, and is not itself being rerouted.
 *
 * @param {object} restaurant lean doc with printAgents and printRedirects
 * @returns {Promise<Array<{ printerKey: string, lastPrintedAt: Date }>>}
 */
export async function eligibleTargets(restaurant, fromKey, now = Date.now()) {
  const live = (restaurant?.printAgents || []).filter(
    (a) => a?.lastSeenAt && now - new Date(a.lastSeenAt).getTime() < AGENT_STALE_MS
  );
  const redirectedAway = new Set(activeRedirects(restaurant?.printRedirects, now).map((r) => r.fromKey));
  const keys = [...new Set(live.flatMap((a) => (a.printerKeys || []).map(String)))]
    .filter((k) => k && k !== fromKey && !redirectedAway.has(k));
  if (!keys.length) return [];

  const latest = await PrintJob.aggregate([
    {
      $match: {
        restaurantId: restaurant._id,
        printerKey: { $in: keys },
        createdAt: { $gte: new Date(now - TARGET_RECENT_MS) },
      },
    },
    { $sort: { createdAt: -1 } },
    { $group: { _id: '$printerKey', status: { $first: '$status' }, printedAt: { $first: '$printedAt' } } },
  ]);
  return latest
    .filter((l) => l.status === 'printed')
    .map((l) => ({ printerKey: l._id, lastPrintedAt: l.printedAt || null }))
    .sort((a, b) => keys.indexOf(a.printerKey) - keys.indexOf(b.printerKey));
}
