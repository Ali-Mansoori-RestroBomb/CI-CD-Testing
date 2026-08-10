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
 * Scope is enforced by WHERE this is mounted: only the six routes the KDS calls.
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

    req.device = { restaurantId: String(restaurant._id), deviceId: device.deviceId, kind: 'kds' };
    // Downstream controllers scope by req.user.restaurantId via assertRestaurantAccess
    // (auth.middleware.js) — the same helper user-auth routes already call.
    req.user = { restaurantId: String(restaurant._id), role: 'kds_device', id: `kds:${device.deviceId}` };

    // Fire-and-forget liveness stamp, throttled to ~once per HEARTBEAT_THROTTLE_MS
    // per device. Unlike the print agent, which stamps lastSeenAt once per socket
    // *connection*, a TV hits this middleware on every HTTP request across six
    // polled routes — writing unconditionally would mean continuous writes to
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
