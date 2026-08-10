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
