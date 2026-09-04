import { printThroughHubOnly } from './printDispatcher.js';
import { readCache } from './offlineCache.js';
import { isHubOrigin } from './hubOrigin.js';

/**
 * Read fresh every time rather than memoising. The previous version cached the
 * restaurant in a module-level variable for the life of the tab, which meant an owner
 * turning KOTs off — or switching printer mode — mid-outage went on printing until
 * somebody reloaded the page. The read is one IndexedDB lookup against a cache that is
 * already warm, once per punch; the staleness was not worth saving it.
 */
async function getRestaurant() {
  const data = await readCache('/restaurants/me');
  return data?.restaurant || data || null;
}

/**
 * Auto-print the KOT for an order punched during an outage.
 *
 * Online, the SERVER prints: every `printOrderReceipt` site also calls
 * `printOrderKOT` (kot.service.js), so a punch reaches the kitchen without the till
 * asking. Offline there is no server, so unless the client does it the kitchen
 * simply never gets a ticket — which is what a shop experiences as "the offline mode
 * does not print".
 *
 * HUB ORIGIN ONLY, deliberately. `offlineOutbox.js`'s Phase 1 note explains why
 * device-only offline printing stays manual: `requestDevice()` pops a Bluetooth
 * pairing dialog, so an automatic print would put one over the till on every punch.
 * That reasoning still holds off the hub and nothing here changes it. On the hub the
 * counter PC's own agent holds the printers and `POST /hub/print` needs no gesture —
 * the "silent via the counter relay" the same note said would arrive in Phase 2.
 *
 * Best-effort by construction: a jammed printer, a hub that will not take the bytes,
 * a missing cache — none of them may break the punch that triggered this. The order
 * is already durably recorded before this runs.
 */
export async function printQueuedOrderKot(order) {
  try {
    if (!order || !isHubOrigin()) return false;
    const restaurant = await getRestaurant();
    const pt = restaurant?.settings?.printerType;
    // 'browser_print' would open the system dialog and 'none' means the outlet does
    // not print at all; neither belongs on an automatic path. 'agent' and
    // 'bluetooth' both end up at the hub relay here, which is silent either way.
    if (!restaurant || !pt || pt === 'none' || pt === 'browser_print') return false;
    if (restaurant?.settings?.kot?.enabled === false) return false;
    return await printThroughHubOnly({ restaurant, order, type: 'kot' });
  } catch {
    return false; // printer unreachable offline — non-fatal, never surfaced to the punch
  }
}

/**
 * The producer is `offlineOutbox.js`, which fires this event after the op is durably
 * recorded. An event rather than a direct import on purpose: the outbox is imported
 * by `axiosInstance`, which `printDispatcher` imports in turn, so importing the
 * printer from the outbox would close a module cycle and leave one of the bindings
 * undefined at init. The event keeps the dependency one-way.
 *
 * This module must be side-effect imported (see `main.jsx`) or this listener never
 * registers — which is precisely how offline auto-KOT came to be dead code from
 * 2026-07-05 until 2026-09-04: the listener was written, the module was never
 * imported, and nothing ever dispatched the event either.
 */
if (typeof window !== 'undefined') {
  window.addEventListener('rb-offline-order-queued', (e) => { printQueuedOrderKot(e.detail?.order); });
}
