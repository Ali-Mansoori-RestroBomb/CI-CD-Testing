import Restaurant from '../../../models/Restaurant.js';
import { stationForItem } from '../../../utils/kotRouting.js';

/**
 * An order reached the kitchen — open a question per dish that a station owns.
 *
 * Hooked to emitOrderNew rather than to KOT printing on purpose: a store with
 * `printerType: 'none'` still has a kitchen, and coupling Chotu to a printer
 * would make the voice loop silently dead for exactly those outlets.
 *
 * Everything here fails soft. This runs on the punch path, and an order must
 * never fail to reach the kitchen because a voice question could not be created.
 */
export async function onOrderPunched(restaurantId, order) {
  if (!isCookableTicket(order)) return;
  try {
    const r = await Restaurant.findById(restaurantId)
      .select('flags.posVoiceSpine settings.kitchen.stations')
      .lean();
    // Flag-gated: off everywhere until a store is switched on.
    if (!r?.flags?.posVoiceSpine) return;

    const stations = r.settings?.kitchen?.stations || [];
    // With nobody assigned to any station there is no one to ask, so this is a
    // no-op rather than a stream of questions to the head chef.
    const staffed = stations.filter((s) => (s.staffIds || []).length);
    if (!staffed.length) return;

    const { getSpine } = await import('./spine.instance.js');
    const spine = getSpine();
    if (!spine) return;

    const headChefId = String(staffed[0].staffIds[0]);
    for (const t of kitchenTicketsFor(order, stations)) {
      await spine.kitchen.onTicket({
        restaurantId: String(restaurantId),
        orderId: String(order._id),
        itemId: t.itemId,
        stationName: t.stationName,
        headChefId,
      });
    }
  } catch (err) {
    console.error('[voice-dialog] could not open kitchen questions:', err.message);
  }
}

/** Statuses the kitchen is not cooking yet (or ever) — no "ready hai kya?" for these. */
const NOT_COOKING = new Set(['pending_approval', 'payment_pending', 'cancelled', 'rejected']);

/**
 * Pure: is this a ticket the kitchen is actually cooking? Imported history
 * (dataOrigin.kind !== 'native') never is — the same guard emitOrderNew had.
 */
export function isCookableTicket(order) {
  if (!order?._id) return false;
  if (order.dataOrigin?.kind && order.dataOrigin.kind !== 'native') return false;
  return !NOT_COOKING.has(order.status);
}

/**
 * Which order lines Chotu should ask about, and of which station. Pure.
 *
 * Resolves the way the printed KOT and the KDS do (named dish → category →
 * stationName → course), against ALL stations: a dish that belongs to an
 * unstaffed station must not be asked of some other station's chef. Order lines
 * carry no stationName of their own, so matching on it alone — as this once did —
 * silently skipped every real punch.
 */
export function kitchenTicketsFor(order, stations) {
  const out = [];
  for (const line of order?.items || []) {
    const station = stationForItem(line, stations);
    if (!station || !(station.staffIds || []).length) continue;
    out.push({ itemId: String(line.menuItemId || line._id), stationName: station.name });
  }
  return out;
}
