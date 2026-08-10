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
export const restaurantRoom = (rid) => `restaurant:${rid}`;
/** @param {string|import('mongoose').Types.ObjectId} rid */
export const staffRoom = (rid) => `staff:${rid}`;
/** @param {string|import('mongoose').Types.ObjectId} rid */
export const agentRoom = (rid) => `agents:${rid}`;
/** @param {string|import('mongoose').Types.ObjectId} rid */
export const kdsRoom = (rid) => `kds:${rid}`;

/**
 * The only events a kitchen board consumes from the shared room.
 *
 * Taken from what the web KDS actually subscribes to — `useKitchenOrders.js`
 * (order:new, order:updated, menu:stock_update) and `KitchenDisplay.jsx`
 * (menu:availability_changed). The board's other three subscriptions are the
 * aggregator ring, which is already delivered through `screen:${rid}:kds`.
 */
export const BOARD_EVENTS = new Set([
  'order:new',
  'order:updated',
  'menu:stock_update',
  'menu:availability_changed',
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
}
