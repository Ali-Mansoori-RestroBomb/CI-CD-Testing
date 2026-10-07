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
import { agentKeyRoom } from '../sockets/rooms.js';

const CACHE_TTL_MS = 30 * 1000;
/** Same "connected" rule as GET /restaurants/me/print-agent/status. */
export const AGENT_STALE_MS = 90 * 1000;
/** A target is judged by its jobs in this window. */
export const TARGET_RECENT_MS = 30 * 60 * 1000;
/** A pending job younger than this is in flight and says nothing yet; older, it counts against. */
export const TARGET_IN_FLIGHT_MS = 2 * 60 * 1000;

/** rid → { flag: boolean, redirects: [], at: number } */
const cache = new Map();

/** Forget one restaurant's cached redirects (or every restaurant's, with no argument). */
export function invalidateRedirectCache(restaurantId) {
  if (restaurantId === undefined) cache.clear();
  else cache.delete(String(restaurantId));
}

/**
 * Cluster mode: the cache above is per process. The redirect endpoints call
 * `broadcastRedirectInvalidate` so EVERY process drops its entry at once —
 * most importantly on Stop, where a stale worker would keep sending KOTs to the
 * target printer after staff were told the original is back.
 */
export const REDIRECT_INVALIDATE_EVENT = 'print:redirect_invalidate';

/** Called once per process (server.js): clear the cache when any process says so. */
export function attachRedirectInvalidation(io) {
  if (!io?.on) return;
  io.on(REDIRECT_INVALIDATE_EVENT, (restaurantId) => {
    if (restaurantId) invalidateRedirectCache(restaurantId);
  });
}

/**
 * Tell the other server processes to drop their cached redirects for this
 * restaurant. The in-memory adapter (no cluster) throws "does not support
 * serverSideEmit()" — there is no other process then, so that is fine.
 */
export function broadcastRedirectInvalidate(io, restaurantId) {
  try {
    io?.serverSideEmit?.(REDIRECT_INVALIDATE_EVENT, String(restaurantId));
  } catch {
    /* single process: nothing else to tell */
  }
}

/**
 * What staff call a printer: `bill` → "Bill printer", `kot` → "Kitchen printer",
 * `kot-bar` → "Bar printer", `area-ac-1` → "ac-1 printer", else "<key> printer".
 * Mirrors printerLabel in client/src/components/PrintFailureBanner.jsx.
 */
export function printerName(key) {
  const k = String(key || 'bill');
  if (k === 'bill') return 'Bill printer';
  if (k === 'kot') return 'Kitchen printer';
  if (k.startsWith('kot-') && k.length > 4) {
    const x = k.slice(4);
    return `${x.charAt(0).toUpperCase()}${x.slice(1)} printer`;
  }
  if (k.startsWith('area-') && k.length > 5) return `${k.slice(5)} printer`;
  return `${k} printer`;
}

const ESC_INIT = Buffer.from([0x1b, 0x40]);
const BOLD_ON = Buffer.from([0x1b, 0x45, 0x01]);
const BOLD_OFF = Buffer.from([0x1b, 0x45, 0x00]);
/** Same sanitising as printer.service's bufLine: ASCII only on the wire. */
const asciiLine = (text) => Buffer.from(`${String(text ?? '').replace(/[^\x20-\x7E]/g, '?')}\n`, 'utf8');

const HEADER_TEXT = Buffer.from('REROUTED FROM ', 'latin1');

/**
 * Does this ticket already carry the REROUTED FROM header? (After an optional
 * leading ESC @: the bytes ESC E 1 followed by "REROUTED FROM ".)
 */
export function hasRerouteHeader(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  const at = buf.length >= 2 && buf[0] === 0x1b && buf[1] === 0x40 ? 2 : 0;
  if (!buf.subarray(at, at + BOLD_ON.length).equals(BOLD_ON)) return false;
  const textAt = at + BOLD_ON.length;
  return buf.subarray(textAt, textAt + HEADER_TEXT.length).equals(HEADER_TEXT);
}

/**
 * Put a bold "REROUTED FROM <printer> (<key>)" line and a blank line on top of a
 * ticket that is printing somewhere other than where it was meant to, so the
 * cook at the target printer knows whose ticket it is (owner-approved
 * 2026-09-19).
 *
 * ESC @ resets the printer, so there must be exactly one and it must come
 * first: if the payload starts with it, the header goes right after it;
 * otherwise init + header go in front. A PDF payload is left alone, and a
 * ticket that already carries the header is returned as it is.
 */
export function withRerouteHeader(buffer, fromKey) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (buf.subarray(0, 4).toString('latin1') === '%PDF') return buf;
  // Already stamped (a rerouted copy rerouted again, or a stamped job whose
  // printer is later redirected): one header, naming the ticket's own printer.
  if (hasRerouteHeader(buf)) return buf;
  const header = Buffer.concat([
    BOLD_ON,
    asciiLine(`REROUTED FROM ${printerName(fromKey)} (${fromKey})`),
    BOLD_OFF,
    asciiLine(''),
  ]);
  const startsWithInit = buf.length >= 2 && buf[0] === 0x1b && buf[1] === 0x40;
  return startsWithInit
    ? Buffer.concat([ESC_INIT, header, buf.subarray(2)])
    : Buffer.concat([ESC_INIT, header, buf]);
}

/**
 * A printer key as the system stores it: dashboard-assigned agent keys and
 * station keys are `trim().slice(0, 40)` on write, and area / Windows printer
 * names are free text — so "Main Kitchen" is a real key. 1–40 characters after
 * trim, no control characters, no '/'. Returns the trimmed key, or null.
 */
export function normPrinterKey(k) {
  if (typeof k !== 'string') return null;
  const t = k.trim();
  if (!t || t.length > 40) return null;
  if (/[\u0000-\u001f\u007f/]/.test(t)) return null;
  return t;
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
 *   - some paired agent holding the key is connected — a live socket in the
 *     key's agent room (the room queuePrintJob addresses), else its
 *     `lastSeenAt` within 90 s;
 *   - the key's latest SETTLED job in the last 30 minutes is not a failure.
 *     Settled = printed or failed, or pending for more than 2 minutes (a stuck
 *     job counts against). A job still in flight says nothing yet, so a busy
 *     printer — or one that just received a reroute — stays eligible;
 *   - not `fromKey`, and not itself being rerouted.
 * A connected printer with no settled job in 30 minutes is offered as
 * `untested: true` (nothing says it is broken; a wrong pick shows up red under
 * that printer, never silently).
 *
 * @param {object} restaurant lean doc with _id, printAgents and printRedirects
 * @param {import('socket.io').Server} [io] for the key-room check
 * @returns {Promise<Array<{ printerKey: string, lastPrintedAt: Date|null, untested: boolean }>>}
 */
export async function eligibleTargets(restaurant, fromKey, now = Date.now(), io = null) {
  const agents = restaurant?.printAgents || [];
  const redirectedAway = new Set(activeRedirects(restaurant?.printRedirects, now).map((r) => r.fromKey));
  // Only keys the endpoints accept AS THEY ARE: an agent-reported ' x ' is its
  // own key room, and the endpoints would trim it to a different key.
  const keys = [...new Set(agents.flatMap((a) => (a?.printerKeys || []).map(String)))]
    .filter((k) => normPrinterKey(k) === k && k !== fromKey && !redirectedAway.has(k));
  if (!keys.length) return [];

  const fresh = (a) => a?.lastSeenAt && now - new Date(a.lastSeenAt).getTime() < AGENT_STALE_MS;
  // Key-room checks together, so K stale keys cost one adapter round trip
  // (or one timeout), not K in a row.
  const liveness = await Promise.all(keys.map(async (key) => {
    if (agents.some((a) => fresh(a) && (a.printerKeys || []).map(String).includes(key))) return true;
    if (!io?.in) return false;
    try {
      return (await io.in(agentKeyRoom(restaurant._id, key)).fetchSockets()).length > 0;
    } catch {
      return false;
    }
  }));
  const connected = keys.filter((_, i) => liveness[i]);
  if (!connected.length) return [];

  const latest = await PrintJob.aggregate([
    {
      $match: {
        restaurantId: restaurant._id,
        printerKey: { $in: connected },
        createdAt: { $gte: new Date(now - TARGET_RECENT_MS) },
        $or: [
          { status: { $in: ['printed', 'failed'] } },
          { status: 'pending', createdAt: { $lt: new Date(now - TARGET_IN_FLIGHT_MS) } },
        ],
      },
    },
    { $sort: { createdAt: -1 } },
    { $group: { _id: '$printerKey', status: { $first: '$status' }, printedAt: { $first: '$printedAt' } } },
  ]);
  const byKey = new Map(latest.map((l) => [l._id, l]));
  const out = [];
  for (const key of connected) {
    const l = byKey.get(key);
    if (!l) out.push({ printerKey: key, lastPrintedAt: null, untested: true });
    else if (l.status === 'printed') out.push({ printerKey: key, lastPrintedAt: l.printedAt || null, untested: false });
  }
  return out;
}
