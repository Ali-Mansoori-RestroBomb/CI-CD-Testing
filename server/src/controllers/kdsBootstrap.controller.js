import Restaurant from '../models/Restaurant.js';
import { parseScreenAgent } from '../utils/kdsScreenHealth.js';

/**
 * Everything a kitchen screen is allowed to know about its own restaurant.
 *
 * This list IS the security boundary, so it is a Mongo projection and not a
 * delete-list applied to a fetched document: a projection can only ever return
 * what is named here, while a delete-list silently passes every field somebody
 * adds to the schema afterwards. `/restaurants/me` — the whole document, plan
 * tier, integration tokens, payment credentials, every paired agent's token — is
 * deliberately NOT in the device allowlist, and this route stands in its place.
 *
 * Each entry earns its place by being read by the board itself:
 *
 *   _id                                the board's every call is
 *                                      /restaurants/:restaurantId/orders...; a
 *                                      device has no user to take that id from
 *   name                               the only human-readable identity on a wall
 *                                      screen — which outlet am I showing?
 *   segment                            cafe/qsr select the counter board
 *                                      (CafeView) and the segment's wording
 *                                      (getLabels)
 *   settings.kitchen.mode              kitchenDisplayEnabled(): 'kot_only' means
 *                                      this outlet works from printed tickets
 *   settings.kitchen.railModeEnabled   selects RailView
 *   settings.kitchen.cafeMode          counter board at an outlet whose segment
 *                                      is not cafe/qsr
 *   settings.kitchen.stations.name         station tabs
 *   settings.kitchen.stations.courseOrders station filtering, client-side
 *   settings.kitchen.stations.chefCount    how many tickets are "on the fire"
 *
 * Note what is NOT here. `stations[].printerKey` routes KOTs to a physical
 * printer — a screen has nothing to print. `flags.spotMapOrdering` would turn on
 * CafeView's per-item Serve buttons, and POST /orders/mark-items-served is not one
 * of the eight routes a device may call, so the buttons would 401 on a wall screen;
 * widening the allowlist for it is a separate decision with its own review.
 *
 *   flags.unifiedKds                   which board a paired TV renders — the
 *                                      new one or one of the legacy three
 *   settings.kitchen.kds               the unified board's own options
 *                                      (readyClearMinutes, batchSameItems,
 *                                      stationSplit, serveStep)
 *   settings.kitchen.autoFireBufferMinutes the rail countdown ("Next course
 *                                      fires in m:ss") the unified board shows
 *                                      for later courses — no longer purely
 *                                      server-side once that countdown reads it
 */
const BOARD_FIELDS = [
  '_id',
  'name',
  'segment',
  'flags.unifiedKds',
  'settings.kitchen.mode',
  'settings.kitchen.railModeEnabled',
  'settings.kitchen.cafeMode',
  'settings.kitchen.kds',
  'settings.kitchen.autoFireBufferMinutes',
  'settings.kitchen.stations.name',
  'settings.kitchen.stations.courseOrders',
  'settings.kitchen.stations.chefCount',
].join(' ');

/**
 * GET /api/v1/kds/bootstrap
 * Auth: a paired kitchen screen ONLY (allowKdsDevice + requireKdsDevice).
 *
 * The restaurant is taken from the token, never from the request — there is no
 * :restaurantId to tamper with, so a screen cannot address another outlet.
 */
/** A lost-press count from the query: an integer 1..1000, else 0 (more than
 *  1000 a minute is not a real kitchen). */
function lostParam(v) {
  if (typeof v !== 'string' || !/^\d+$/.test(v)) return 0;
  const n = Number(v);
  return n >= 1 && n <= 1000 ? n : 0;
}

export async function getKdsBootstrap(req, res, next) {
  try {
    const restaurant = await Restaurant.findById(req.device.restaurantId)
      .select(BOARD_FIELDS)
      .lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    /**
     * Lost presses since the last report, by reason (client pressTracker.js):
     * `replaced` (a new press began before this one ended — its element went away),
     * `moved` (released off the control or past the slop) and `cancel` (the browser
     * took the press over). Each is a separate query param and each is clamped on
     * its own; an older client still sends one total as `lost`, which counts toward
     * lostTaps but toward no reason.
     */
    const byReason = {
      replaced: lostParam(req.query?.lostReplaced),
      moved: lostParam(req.query?.lostMoved),
      cancel: lostParam(req.query?.lostCancel),
    };
    const lostTotal = byReason.replaced + byReason.moved + byReason.cancel + lostParam(req.query?.lost);
    const { appVersion, webView } = parseScreenAgent(req.headers?.['user-agent']);
    /**
     * Matched by the caller's own token, not by deviceId. A TV keeps its deviceId
     * across an unpair, so a store can hold two rows with the same deviceId (one
     * paired before the claim de-duplicated them); the token is unique (index on
     * kdsDevices.token) and is exactly the row allowKdsDevice authenticated. Read
     * from the header here so it never travels on req.device; never logged, never
     * returned.
     */
    const auth = req.headers?.authorization;
    const token = typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (token) {
      // Awaited (one indexed update, once a minute per screen) so the write is done
      // before we answer; swallowed so a failed health write never costs the screen
      // its board.
      await Restaurant.updateOne(
        { _id: restaurant._id, 'kdsDevices.token': token },
        {
          $set: {
            'kdsDevices.$.health.appVersion': appVersion,
            'kdsDevices.$.health.webView': webView,
            'kdsDevices.$.health.reportedAt': new Date(),
          },
          $inc: {
            'kdsDevices.$.health.lostTaps': lostTotal,
            'kdsDevices.$.health.lostByReason.replaced': byReason.replaced,
            'kdsDevices.$.health.lostByReason.moved': byReason.moved,
            'kdsDevices.$.health.lostByReason.cancel': byReason.cancel,
          },
          $min: { 'kdsDevices.$.health.lostTapsSince': new Date() },
        },
      ).catch(() => {});
    }
    // `device` is about the CALLER, not the restaurant — which is why it sits
    // beside the projection rather than inside it, and why widening it does not
    // widen what a screen learns about the outlet. It carries no secret: a screen
    // is being told what it is, and it already holds its own token.
    res.json({ ...restaurant, device: { screen: req.device.screen } });
  } catch (err) {
    next(err);
  }
}
