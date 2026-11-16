/**
 * Socket.IO room names, by who is allowed to hear.
 *
 * `restaurant:${rid}` is the shared room and carries eighteen different events,
 * so it is not a permission level — it is everybody in the outlet: staff
 * sessions, print agents, and paired kitchen screens alike. These three narrow
 * it, and exist because "everybody" stopped being an acceptable audience once a
 * device with no user behind it could join:
 *
 * - `staffRoom` — staff sessions only, under the same #28 gate as the shared
 *   room, so no human's subscriptions change. For what a kitchen wall has no
 *   business showing: that a payment landed, that a par was accepted, what a
 *   bill said.
 * - `agentRoom` — print agents only. `print:job` carries the whole bill as
 *   ESC/POS base64 and was going to every socket in the outlet.
 * - `kdsRoom` — paired screens only. The handle a revoke works through, and
 *   where the board's own events belong.
 *
 * Deliberately dependency-free: four modules across services, controllers and
 * the socket wiring need this vocabulary, and none of them should have to
 * import the socket server to say a room's name.
 */

/** @param {string|import('mongoose').Types.ObjectId} rid */
import { outcomeForStatus } from '../services/kitchen/chefQueue.js';

export const restaurantRoom = (rid) => `restaurant:${rid}`;
/** @param {string|import('mongoose').Types.ObjectId} rid */
export const staffRoom = (rid) => `staff:${rid}`;
/** @param {string|import('mongoose').Types.ObjectId} rid */
export const agentRoom = (rid) => `agents:${rid}`;
/**
 * One room per printer key — the room a job for that printer is emitted to.
 *
 * `agentRoom` reaches every agent in the outlet, which was wrong for print jobs:
 * an agent that does not own the key fails instantly (a sync config read) while
 * the agent that does own it is still opening a socket to the printer, and the
 * ack handler marks a job failed on the FIRST ack from ANY agent. The wrong
 * machine won every time. Addressing the owner directly removes the race rather
 * than papering over it in the ack.
 *
 * @param {string|import('mongoose').Types.ObjectId} rid
 * @param {string} key printerKey — 'bill' | 'kot' | 'kot-<station>'
 */
export const agentKeyRoom = (rid, key) => `agents:${rid}:${key}`;
/** @param {string|import('mongoose').Types.ObjectId} rid */
export const kdsRoom = (rid) => `kds:${rid}`;

/**
 * The events a kitchen board consumes from the shared room.
 *
 * Taken from what the web KDS actually subscribes to — `useKitchenOrders.js`
 * (order:new, order:updated, menu:stock_update), `KitchenDisplay.jsx`
 * (menu:availability_changed) and `useAggregatorRing.js` (order:new_aggregator).
 *
 * `order:new_aggregator` belongs here despite being listed in
 * `SCREEN_GATED_EVENTS`, and the difference is easy to get wrong: that set only
 * governs events passing through `getSocketEmitter`, and the one live producer
 * (`aggregator.webhook.controller.js`) emits straight at the room instead. So
 * for a Swiggy/Zomato ticket this is a shared-room event in practice, and it is
 * the ONLY signal the board gets — with the default `autoAccept: false` the
 * order is created `pending_approval`, which the board's own fetch filter
 * excludes, and `aggregator:ring` merely updates the countdown of an alert this
 * event already raised.
 *
 * The board's remaining two subscriptions, `aggregator:ring` and
 * `aggregator:ring_done`, do go through the screen room.
 */
export const BOARD_EVENTS = new Set([
  'order:new',
  'order:updated',
  'menu:stock_update',
  'menu:availability_changed',
  'order:new_aggregator',
]);

/**
 * Emit an order event to the dashboard AND to any paired kitchen screen.
 *
 * A screen is not in `restaurant:${rid}` — that room carries eighteen event
 * families including the printed bill, and a TV on a kitchen wall is not
 * entitled to all of them. So the four events a board genuinely needs are sent
 * to both rooms, and everything else stays where it was.
 *
 * The mirror is allow-listed by construction rather than by convention: an
 * event that is not a board event still reaches the dashboard exactly as
 * before, and simply does not reach screens. Routing something new through here
 * by mistake therefore cannot leak it — it can only fail to mirror it.
 *
 * `io` is passed in rather than taken from the module-level instance because
 * every call site already holds one (`req.app.get('io')`, often behind an
 * `if (io)` guard), and several tests hand those call sites a stub.
 *
 * @param {import('socket.io').Server|null|undefined} io
 * @param {string|import('mongoose').Types.ObjectId} rid
 * @param {string} event
 * @param {any} payload
 */
export function emitToBoards(io, rid, event, payload) {
  if (!io || !rid) return;
  io.to(restaurantRoom(rid)).emit(event, payload);
  if (BOARD_EVENTS.has(event)) io.to(kdsRoom(rid)).emit(event, payload);
  // Every punch path announces a new ticket through here — manual/Fast POS, the
  // customer PWA, payments, approvals, room service — so this is the one place
  // Chotu can hear about ALL of them. It used to hang off emitOrderNew, which
  // nothing calls any more, so no real order ever opened a question.
  if (event === 'order:new') {
    // F6 (#176): the punch closes the captain's guest-listening window.
    try { guestWindowCloseHook(io, rid, payload); } catch { /* never fails a punch */ }
    orderPunchedHook(rid, payload);
  }
  // K1 (#174): an order finished or cancelled anywhere — KDS tap, dashboard,
  // aggregator, rider — takes its tickets off the chefs' queues.
  if (event === 'order:updated') orderUpdatedHook(rid, payload);
}

/**
 * Loaded lazily: this module is imported everywhere, and the voice spine pulls in
 * models. Fire-and-forget — announcing a ticket must never fail over voice.
 */
let orderPunchedHook = (rid, order) => {
  import('../services/voice/dialog/onOrderPunched.js')
    .then(({ onOrderPunched }) => onOrderPunched(rid, order))
    .catch((err) => {
  console.error('[voice-dialog] order-punch hook failed:', err);
});
};

/** Test seam: swap the new-ticket hook. Returns the previous one. */
export function setOrderPunchedHookForTest(fn) {
  const prev = orderPunchedHook;
  orderPunchedHook = fn;
  return prev;
}

/** F6 (#176): loaded lazily and fire-and-forget, like the new-ticket hook. */
let guestWindowCloseHook = (io, rid, order) => {
  import('../services/voice/guest/guestWindowClose.js')
    .then(({ closeGuestWindow }) => closeGuestWindow(io, rid, order))
    .catch(() => {});
};

/** Test seam: swap the guest-window close hook. Returns the previous one. */
export function setGuestWindowCloseHookForTest(fn) {
  const prev = guestWindowCloseHook;
  guestWindowCloseHook = fn;
  return prev;
}

/**
 * Close the queue entries of an order that left the kitchen. Exported for its
 * test. Payloads that are not an order with a finishing status (a table merge,
 * an ETA tweak) return before any query.
 */
export async function closeQueueForUpdate(order, queue) {
  const outcome = outcomeForStatus(order?.status);
  if (!outcome || !order?._id) return 0;
  return queue.closeOrder({ orderId: String(order._id) }, outcome);
}

/** Lazily loads the queue (it pulls in models). Fire-and-forget, like the punch hook. */
let orderUpdatedHook = (rid, order) => {
  if (!outcomeForStatus(order?.status) || !order?._id) return;
  import('../services/kitchen/chefQueue.instance.js')
    .then(({ getChefQueue }) => closeQueueForUpdate(order, getChefQueue()))
    .catch(() => {});
};

/** Test seam: swap the order-updated hook. Returns the previous one. */
export function setOrderUpdatedHookForTest(fn) {
  const prev = orderUpdatedHook;
  orderUpdatedHook = fn;
  return prev;
}

/**
 * Owner + manager sessions only. Support replies discuss billing and plans;
 * staffRoom also reaches kitchen and cashier sessions.
 * @param {string|import('mongoose').Types.ObjectId} rid
 */
export const supportRoom = (rid) => `support:${rid}`;
/** Every admin with support_chat, on the /admin namespace. Summary rows only. */
export const ADMIN_POOL_ROOM = 'admin:support:pool';
/** Claimant (or root) of one ticket — joined by a server-checked `support:watch`, left on release/reassign. */
export const adminTicketRoom = (ticketId) => `admin:support:ticket:${ticketId}`;
/** One admin's sockets. */
export const adminUserRoom = (adminId) => `admin:user:${adminId}`;
