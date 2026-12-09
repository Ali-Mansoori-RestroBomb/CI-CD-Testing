import Restaurant from '../models/Restaurant.js';

/** Minimum gap between lastSeenAt writes for the same kiosk. Same throttle, and
 *  the same reasoning, as deviceAuth.middleware.js: Restaurant is the largest
 *  and most-read document per tenant, and an unthrottled stamp on every request
 *  would write to it continuously through service. */
const HEARTBEAT_THROTTLE_MS = 60 * 1000;

/**
 * Authenticate a paired HR KIOSK, not a user.
 *
 * The counter tablet is shared and unattended between marks. Making twenty
 * people type passwords into it at shift start would destroy the
 * thirty-seconds-a-day target the whole programme is built around, and would
 * put twenty passwords on one shoulder-surfable screen. So the DEVICE carries a
 * long-lived token, revocable per tablet from the dashboard, and the person is
 * chosen from a roster with a selfie binding the mark to them.
 *
 * DIFFERS FROM allowKdsDevice IN ONE WAY, deliberately: that one never rejects,
 * because its routes serve both screens and humans, so an unrecognised token
 * simply falls through to normal user auth. The kiosk's routes serve ONLY
 * kiosks — there is no human caller to accommodate — so an unknown token is a
 * 401 rather than an anonymous request passed along.
 */
export async function requireHrKiosk(req, res, next) {
  try {
    const header = req.headers?.authorization;
    if (!header?.startsWith('Bearer ')) return res.status(401).json({ error: 'Unauthorized' });
    const token = header.slice(7);
    if (!token) return res.status(401).json({ error: 'Unauthorized' });

    const restaurant = await Restaurant.findOne({ 'hrKiosks.token': token })
      .select('_id hrKiosks')
      .lean();
    if (!restaurant) return res.status(401).json({ error: 'Unauthorized' });

    const device = (restaurant.hrKiosks ?? []).find((d) => d.token === token);
    if (!device) return res.status(401).json({ error: 'Unauthorized' });

    req.kiosk = { restaurantId: String(restaurant._id), deviceId: device.deviceId };
    // Controllers scope by req.user.restaurantId via the same assertRestaurantMatch
    // helper the user-auth routes call, so the principal has to look like one.
    req.user = {
      restaurantId: String(restaurant._id),
      role: 'hr_kiosk',
      id: `kiosk:${device.deviceId}`,
    };

    const lastSeenMs = device.lastSeenAt ? new Date(device.lastSeenAt).getTime() : 0;
    if (Date.now() - lastSeenMs >= HEARTBEAT_THROTTLE_MS) {
      Restaurant.updateOne(
        { _id: restaurant._id, 'hrKiosks.token': token },
        { $set: { 'hrKiosks.$.lastSeenAt': new Date() } },
      ).catch(() => {});
    }

    return next();
  } catch (err) { return next(err); }
}

/**
 * The tenant check, as a property of the MOUNT rather than of the handler.
 *
 * The controllers keep their own assertRestaurantMatch as well — two layers,
 * the same shape the HR owner routes use — but a handler that someday forgets
 * its copy is an IDOR, whereas a route built from this helper cannot forget.
 * Ops learned this the hard way; see the comment on `gate` in hr.routes.js.
 *
 * Fails closed on a route with no :restaurantId.
 */
export function requireKioskOwnsRestaurant(req, res, next) {
  const owned = req.kiosk?.restaurantId;
  if (owned && req.params?.restaurantId && req.params.restaurantId === owned) return next();
  return res.status(403).json({ error: 'Forbidden' });
}
