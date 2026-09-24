/**
 * Failed-print alerts — the staff-facing half of `flags.printFailureAlerts`.
 *
 * Why: on 2026-09-19 Jalaram's main kitchen printer failed every ticket for ~9
 * hours (159 KOTs, "LAN printer connection timeout") and nobody noticed. The
 * PrintJob recorded each failure; nothing told a human.
 *
 * These helpers only ever ADD a socket event after printing has already done
 * its own write. They never throw and are called without `await` from the
 * print paths, so neither a slow flag read nor a broken adapter can delay or
 * fail a print.
 *
 * Audience: `staffRoom` — staff sessions under the same #28 gate as the shared
 * room. Print agents (which sit in `restaurant:${rid}`) do not need these, and
 * paired kitchen screens are in neither room.
 */
import Restaurant from '../models/Restaurant.js';
import { staffRoom } from '../sockets/rooms.js';

/** How long a flag read is trusted. A flip reaches the emitters within this. */
const FLAG_TTL_MS = 30 * 1000;
/** rid → { on: boolean, exp: number } */
const flagCache = new Map();

/** Test hook: forget every cached flag read. */
export function _resetPrintAlertsCache() {
  flagCache.clear();
}

/**
 * Is `flags.printFailureAlerts` on for this restaurant? One tiny projected read
 * per restaurant per 30 s — a busy kitchen acks hundreds of jobs an hour, and
 * the flag is off almost everywhere, so this must not be a query per ack.
 *
 * @param {string|import('mongoose').Types.ObjectId} restaurantId
 * @returns {Promise<boolean>}
 */
export async function isPrintAlertsEnabled(restaurantId) {
  const key = String(restaurantId);
  const now = Date.now();
  const hit = flagCache.get(key);
  if (hit && hit.exp > now) return hit.on;
  const doc = await Restaurant.findById(restaurantId).select('flags.printFailureAlerts').lean();
  const on = doc?.flags?.printFailureAlerts === true;
  flagCache.set(key, { on, exp: now + FLAG_TTL_MS });
  return on;
}

/**
 * Tell staff screens a ticket did not print.
 *
 * @param {import('socket.io').Server|null|undefined} io
 * @param {string|import('mongoose').Types.ObjectId} restaurantId
 * @param {{ _id: any, printerKey?: string, type?: string, label?: string, createdAt?: Date }} job
 * @param {{ error?: string, reason?: 'failed'|'no_agent' }} [info]
 *   `no_agent`: the job is still pending and prints if an agent reconnects —
 *   the banner shows it as waiting, not failed.
 */
export async function notifyPrintFailed(io, restaurantId, job, info = {}) {
  try {
    if (!io || !restaurantId || !job) return;
    if (!(await isPrintAlertsEnabled(restaurantId))) return;
    io.to(staffRoom(restaurantId)).emit('print:failed', {
      jobId: String(job._id),
      printerKey: job.printerKey || 'bill',
      type: job.type || 'receipt',
      label: job.label || null,
      error: info.error || 'print error',
      reason: info.reason || 'failed',
      // When the ticket was queued (the order), as opposed to `at` (when it
      // failed): the banner's "last 15 min" and confirm threshold use it.
      createdAt: job.createdAt ? new Date(job.createdAt).toISOString() : null,
      at: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[printAlerts] print:failed emit skipped:', err.message);
  }
}

/**
 * Tell staff screens a printer printed again, so a banner can say "printing
 * again — safe to reprint" and drop a job that was only waiting for an agent.
 *
 * @param {import('socket.io').Server|null|undefined} io
 * @param {string|import('mongoose').Types.ObjectId} restaurantId
 * @param {{ _id: any, printerKey?: string }} job
 */
export async function notifyPrintOk(io, restaurantId, job) {
  try {
    if (!io || !restaurantId || !job) return;
    if (!(await isPrintAlertsEnabled(restaurantId))) return;
    io.to(staffRoom(restaurantId)).emit('print:ok', {
      jobId: String(job._id),
      printerKey: job.printerKey || 'bill',
      at: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[printAlerts] print:ok emit skipped:', err.message);
  }
}

/**
 * Tell every till that these jobs were reprinted or dismissed, so their
 * banners drop them instead of offering a Reprint that would only be skipped.
 *
 * No flag read here: the only callers are the /print-jobs endpoints, which
 * have just checked the flag fresh (they 404 while it is off).
 *
 * @param {import('socket.io').Server|null|undefined} io
 * @param {string|import('mongoose').Types.ObjectId} restaurantId
 * @param {string[]} jobIds
 */
export function emitPrintResolved(io, restaurantId, jobIds) {
  try {
    if (!io?.to || !restaurantId || !jobIds?.length) return;
    io.to(staffRoom(restaurantId)).emit('print:resolved', { jobIds: jobIds.map(String) });
  } catch (err) {
    console.error('[printAlerts] print:resolved emit skipped:', err.message);
  }
}

/**
 * Tell every till the printer reroutes changed (set or stopped), with the full
 * active list so a banner can simply replace what it shows.
 *
 * No flag read: the only callers are the /print-redirects endpoints, which have
 * just checked the flag fresh (they 404 while it is off).
 *
 * @param {import('socket.io').Server|null|undefined} io
 * @param {string|import('mongoose').Types.ObjectId} restaurantId
 * @param {Array<object>} redirects
 */
export function emitRedirectChanged(io, restaurantId, redirects) {
  try {
    if (!io?.to || !restaurantId) return;
    io.to(staffRoom(restaurantId)).emit('print:redirect_changed', { redirects: redirects || [] });
  } catch (err) {
    console.error('[printAlerts] print:redirect_changed emit skipped:', err.message);
  }
}
