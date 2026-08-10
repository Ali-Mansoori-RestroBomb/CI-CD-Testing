import Restaurant from '../models/Restaurant.js';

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
    // Downstream controllers read req.user.restaurantId via assertRestaurantMatch.
    req.user = { restaurantId: String(restaurant._id), role: 'kds_device', id: `kds:${device.deviceId}` };

    // Fire-and-forget liveness, mirroring the print agent's socket heartbeat.
    Restaurant.updateOne(
      { _id: restaurant._id, 'kdsDevices.token': token },
      { $set: { 'kdsDevices.$.lastSeenAt': new Date() } },
    ).catch(() => {});

    return next();
  } catch (err) { return next(err); }
}
