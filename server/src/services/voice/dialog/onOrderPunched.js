import Restaurant from '../../../models/Restaurant.js';
import Order from '../../../models/Order.js';
import { outcomeForStatus } from '../../kitchen/chefQueue.js';
import { stationForItem } from '../../../utils/kotRouting.js';
import { estimateAskSec } from '../../kitchen/chefEstimate.js';
import { prepMinByIds, pushAskNoEarlierThan } from '../../kitchen/askTiming.js';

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
export async function onOrderPunched(restaurantId, order, deps = {}) {
  if (!isCookableTicket(order)) return;
  try {
    const cfg = await loadPunchConfig(restaurantId);
    // Flag-gated: off everywhere until a store is switched on.
    if (!cfg?.spineOn) return;

    const { stations } = cfg;
    // With nobody assigned to any station there is no one to ask, so this is a
    // no-op rather than a stream of questions to the head chef.
    const staffed = stations.filter((s) => (s.staffIds || []).length);
    if (!staffed.length) return;

    // `deps.getSpine` is a test seam; production passes nothing.
    const getSpine = deps.getSpine || (await import('./spine.instance.js')).getSpine;
    const spine = getSpine();
    if (!spine) return;

    // K1 (#174): the queue rides on the ask — same chef, same ticket. Off, this
    // is the launch path exactly as it was.
    let queue = null;
    if (cfg.queueOn) {
      try {
        queue = await (await import('../../kitchen/chefQueueLoader.js')).loadChefQueue();
      } catch (err) {
        console.error('[chef-queue] queue unavailable, asking without it:', err.message);
      }
    }

    const headChefId = String(staffed[0].staffIds[0]);
    const label = spokenOrderLabel(order);
    for (const t of kitchenTicketsFor(order, stations)) {
      const q = await spine.kitchen.onTicket({
        restaurantId: String(restaurantId),
        orderId: String(order._id),
        stationName: t.stationName,
        itemIds: t.itemIds,
        items: t.items,
        label,
        headChefId,
      });
      if (queue) {
        await enqueueAsked({
          restaurantId: String(restaurantId), orderId: String(order._id), ticket: t, label, askedOf: q?.askedOf,
        }, queue);
        // K2 (#175): a dish waiting behind the chef's current work is not asked
        // about as if it had started at punch. One station failing here must not
        // stop the next station being asked.
        try {
          await retimeIfWaiting({
            restaurantId: String(restaurantId), orderId: String(order._id), stationName: t.stationName, chefId: q?.askedOf,
          }, queue);
        } catch (err) {
          console.error('[chef-queue] re-time at punch failed:', err.message);
        }
      }
    }
    if (queue) await settleIfAlreadyClosed(order._id, queue);
  } catch (err) {
    console.error('[voice-dialog] could not open kitchen questions:', err.message);
  }
}

/** The punch path's one read of the restaurant. */
export async function loadPunchConfig(restaurantId) {
  const r = await Restaurant.findById(restaurantId)
    .select('flags.posVoiceSpine flags.posVoiceKitchenQueue settings.kitchen.stations')
    .lean();
  if (!r) return null;
  const spineOn = r.flags?.posVoiceSpine === true;
  return {
    spineOn,
    // The spine picks the chef; with it off there is nobody to queue for.
    queueOn: spineOn && r.flags?.posVoiceKitchenQueue === true,
    stations: r.settings?.kitchen?.stations || [],
  };
}

/** Put the ticket Chotu just asked about on the asked chef's queue. */
export async function enqueueAsked({ restaurantId, orderId, ticket, label = null, askedOf }, queue) {
  if (!askedOf) return false;
  return queue.enqueue({
    restaurantId,
    chefId: String(askedOf),
    orderId,
    stationName: ticket.stationName,
    items: ticket.items || [],
    itemIds: ticket.itemIds || [],
    label,
  });
}

/**
 * K2 (#175): the ticket just queued is waiting behind the chef's current work,
 * so its first "ready hai?" moves to when the chef could plausibly be done with
 * everything ahead of it and then this. Later only, and only while unasked —
 * the start notice (startNotice.js) re-times it properly once the dish starts.
 */
export async function retimeIfWaiting(
  { restaurantId, orderId, stationName, chefId }, queue, { now = Date.now, prepLookup = prepMinByIds } = {},
) {
  if (!chefId) return false;
  const q = await queue.queueFor(restaurantId, String(chefId));
  const idx = q.waiting.findIndex((w) => w.orderId === orderId && w.stationName === stationName);
  if (idx === -1) return false; // started at once (chef was idle), or not queued
  const self = q.waiting[idx];
  const waitingAhead = q.waiting.slice(0, idx);
  const involved = [q.inProgress, ...waitingAhead, self].filter(Boolean);
  const prepMinById = await prepLookup(involved.flatMap((e) => e.itemIds || []));
  const t = now();
  const sec = estimateAskSec({ self, inProgress: q.inProgress, waitingAhead, prepMinById, now: t });
  return pushAskNoEarlierThan({ restaurantId, orderId, stationName }, t + sec * 1000);
}

/**
 * A KDS Ready tap can land between the punch and the enqueue above: the
 * order:updated close finds nothing, then the enqueue leaves a row waiting
 * forever. One status read after queueing closes that window.
 */
export async function settleIfAlreadyClosed(orderId, queue, OrderModel = Order) {
  const o = await OrderModel.findById(orderId).select('status').lean();
  const outcome = outcomeForStatus(o?.status);
  if (!outcome) return 0;
  return queue.closeOrder({ orderId: String(orderId) }, outcome);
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
 * Which stations Chotu should ask about for this order, and about which dishes.
 * Pure. ONE ticket per station, not per dish: an Americano + Cappuccino order
 * used to open two identical "ready hai kya?" questions, and answering either
 * marked the whole order ready.
 *
 * Resolves the way the printed KOT and the KDS do (named dish → category →
 * stationName → course), against ALL stations: a dish that belongs to an
 * unstaffed station must not be asked of some other station's chef. Order lines
 * carry no stationName of their own, so matching on it alone — as this once did —
 * silently skipped every real punch.
 */
export function kitchenTicketsFor(order, stations) {
  const byStation = new Map();
  for (const line of order?.items || []) {
    const station = stationForItem(line, stations);
    if (!station || !(station.staffIds || []).length) continue;
    const t = byStation.get(station.name) || { stationName: station.name, itemIds: [], items: [] };
    t.itemIds.push(String(line.menuItemId || line._id));
    const name = line.name || 'item';
    const qty = Number(line.quantity) > 0 ? Number(line.quantity) : 1;
    const same = t.items.find((x) => x.name === name);
    if (same) same.qty += qty; else t.items.push({ name, qty });
    byStation.set(station.name, t);
  }
  return [...byStation.values()];
}

/**
 * How the kitchen names this order out loud. Pure. The label printed on the
 * ticket wins (a spot like "P-1"), then the table, then the counter token.
 */
export function spokenOrderLabel(order) {
  if (order?.tableLabel) return `Table ${order.tableLabel}`;
  if (order?.tableNumber != null && order.orderType === 'dine_in') return `Table ${order.tableNumber}`;
  if (order?.tokenNumber != null) return `Token ${order.tokenNumber}`;
  const digits = String(order?.orderNumber || '').replace(/\D/g, '');
  return digits ? `Order ${digits}` : 'Order';
}
