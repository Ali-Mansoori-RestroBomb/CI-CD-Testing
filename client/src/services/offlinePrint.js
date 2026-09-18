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
/**
 * Shared gate for every automatic offline print. Returns the restaurant when printing
 * is allowed at all, or null.
 *
 * 'browser_print' would open the system dialog and 'none' means the outlet does not
 * print; neither belongs on a path with no human behind it. 'agent' and 'bluetooth'
 * both end up at the hub relay, which is silent either way.
 */
async function printableRestaurant(order) {
  if (!order || !isHubOrigin()) return null;
  const restaurant = await getRestaurant();
  const pt = restaurant?.settings?.printerType;
  if (!restaurant || !pt || pt === 'none' || pt === 'browser_print') return null;
  return restaurant;
}

export async function printQueuedOrderKot(order) {
  try {
    const restaurant = await printableRestaurant(order);
    if (!restaurant) return false;
    if (restaurant?.settings?.kot?.enabled === false) return false;
    return await printThroughHubOnly({ restaurant, order, type: 'kot' });
  } catch {
    return false; // printer unreachable offline — non-fatal, never surfaced to the punch
  }
}

/**
 * The customer's bill for a punch that took the money at the till.
 *
 * Mirrors `createManualOrder`, which online prints the receipt only when a payment was
 * captured at punch time (`if (paid && req.body?.print !== false)`). An unpaid counter
 * punch is a running tab — its bill prints at settle, not now — and a dine-in round is
 * settled later against the whole table, so neither prints here.
 *
 * The slip carries the hub's reference ("A-3") where a live order would carry its
 * orderNumber, and no GST invoice number: `markBillDone` mints that server-side on
 * replay precisely because the device cannot. See the note in the commit for why that
 * makes an offline bill a payment receipt rather than a tax invoice.
 */
export async function printQueuedOrderBill(order) {
  try {
    const restaurant = await printableRestaurant(order);
    if (!restaurant) return false;
    if (order?.payment?.status !== 'paid') return false;
    return await printThroughHubOnly({ restaurant, order, type: 'bill' });
  } catch {
    return false;
  }
}

/**
 * Everything the server would have printed for this punch, had there been a server.
 * KOT first — the kitchen is what the shop is waiting on — then the bill, and a
 * failure of either must not stop the other.
 */
export async function printForQueuedOrder(order) {
  const kot = await printQueuedOrderKot(order);
  const bill = await printQueuedOrderBill(order);
  return { kot, bill };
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
  window.addEventListener('rb-offline-order-queued', (e) => { printForQueuedOrder(e.detail?.order); });
}
