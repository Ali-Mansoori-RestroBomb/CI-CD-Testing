import Restaurant from '../models/Restaurant.js';

/** Minimum gap between lastSeenAt writes for the same device. See the comment
 *  at the write site — this is a request-rate throttle, not a staleness rule;
 *  it just needs to stay comfortably under the 90s "connected" window that
 *  print-agent status already uses to define liveness. */
const HEARTBEAT_THROTTLE_MS = 60 * 1000;

/**
 * Authenticate a paired KITCHEN SCREEN, not a user.
 *
 * A TV is unattended: a 24h user JWT would drop it out mid-service and someone
 * would retype a password on a shared screen with a remote. So it carries a
 * long-lived device token instead, revocable per screen from the dashboard.
 *
 * This middleware never rejects. An unrecognised token simply is not a device, and
 * the request falls through to normal user auth — so mounting it in front of a
 * route cannot break that route for staff.
 *
 * Scope is enforced by WHERE this is mounted: only the eleven routes the KDS calls.
 * Nothing here grants access to settings, menus, reports or the cash register.
 */
export async function allowKdsDevice(req, _res, next) {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) return next();
    const token = header.slice(7);
    if (!token) return next();

    const restaurant = await Restaurant.findOne({ 'kdsDevices.token': token })
      .select('_id kdsDevices')
      .lean();
    if (!restaurant) return next();

    const device = (restaurant.kdsDevices ?? []).find((d) => d.token === token);
    if (!device) return next();

    // `screen` decides whether this device renders the kitchen board or the
    // customer-facing pickup board. Defaulted here rather than trusted from the
    // document, so a row written before the field existed is a kitchen board.
    req.device = {
      restaurantId: String(restaurant._id),
      deviceId: device.deviceId,
      kind: 'kds',
      screen: device.screen === 'pickup' ? 'pickup' : 'kitchen',
    };
    // Downstream controllers scope by req.user.restaurantId via assertRestaurantAccess
    // (auth.middleware.js) — the same helper user-auth routes already call.
    req.user = { restaurantId: String(restaurant._id), role: 'kds_device', id: `kds:${device.deviceId}` };

    // Fire-and-forget liveness stamp, throttled to ~once per HEARTBEAT_THROTTLE_MS
    // per device. Unlike the print agent, which stamps lastSeenAt once per socket
    // *connection*, a TV hits this middleware on every HTTP request across the
    // eleven allowlisted routes — writing unconditionally would mean continuous writes to
    // Restaurant, the largest and most-read document per tenant, for the whole
    // service. The "connected = lastSeenAt within 90s" rule (print-agent status)
    // already tolerates staleness well past this throttle window.
    const lastSeenMs = device.lastSeenAt ? new Date(device.lastSeenAt).getTime() : 0;
    if (Date.now() - lastSeenMs >= HEARTBEAT_THROTTLE_MS) {
      Restaurant.updateOne(
        { _id: restaurant._id, 'kdsDevices.token': token },
        { $set: { 'kdsDevices.$.lastSeenAt': new Date() } },
      ).catch(() => {});
    }

    return next();
  } catch (err) { return next(err); }
}

/**
 * Wrap one user-auth middleware so a recognised screen walks past it.
 *
 * Deliberately preserves the middleware instance and its position — a human's
 * request runs the identical chain in the identical order.
 */
function skipForScreen(mw) {
  return function kdsScreenBypass(req, res, next) {
    if (req.device) return next();
    return mw(req, res, next);
  };
}

/**
 * The tenant check for the device path.
 *
 * The user guards never compared `:restaurantId` against the caller's own
 * restaurant — the controllers do that, each with its own copy of
 * `assertRestaurantMatch`. A device skips the user chain, so this makes the
 * tenant check a property of the mount instead of of the handler: a screen
 * paired to outlet A cannot address outlet B even if a handler someday forgets
 * to call the helper. Fails closed on a route with no `:restaurantId`.
 */
function requireDeviceOwnsRestaurant(req, res, next) {
  if (!req.device) return next();
  if (req.params.restaurantId && req.params.restaurantId === req.device.restaurantId) return next();
  return res.status(403).json({ error: 'Forbidden' });
}

/**
 * Accept EITHER a paired kitchen screen OR the route's existing user guard.
 *
 * This BRANCHES, it does not chain. `authenticate` (auth.middleware.js) 401s on
 * any Bearer token that is not a valid JWT and overwrites `req.user`
 * unconditionally, so `[allowKdsDevice, ...requireKitchen]` would reject every
 * screen — and clear the staff auth cookie on the way out — before any role
 * check ran. Here a recognised screen skips the whole user chain, and everyone
 * else runs it untouched.
 *
 * Scope is the mount: use this only on the routes the KDS actually calls. It
 * grants nothing by role, so no guard's allow-list widens and no other route
 * changes behaviour. Plan gates stay OUTSIDE the wrapper on purpose — a screen
 * at an expired outlet should stop working exactly as its staff do.
 *
 * @param {Function|Function[]} userGuard the guard the route already used
 * @returns {Function[]} middleware chain to use in its place
 */
export function kdsScreenOr(userGuard) {
  const chain = [userGuard].flat(Infinity).filter(Boolean);
  return [allowKdsDevice, requireDeviceOwnsRestaurant, ...chain.map(skipForScreen)];
}
