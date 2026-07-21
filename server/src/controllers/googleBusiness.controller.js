import Restaurant from '../models/Restaurant.js';
import { assertRestaurantAccess } from '../middleware/auth.middleware.js';
import * as gbp from '../services/googleBusiness.service.js';

const OWNER_ROLES = ['owner', 'manager'];

function appUrl() {
  return (process.env.MARKETING_APP_URL || process.env.CLIENT_URL || 'http://localhost:5178').replace(/\/$/, '');
}
/** Always redirect to our own trusted settings page — never a value from the request (no open redirect). */
function settingsRedirect(statusCode) {
  return `${appUrl()}/marketing-kit/settings?google=${encodeURIComponent(statusCode)}`;
}

/** GET /:rid/marketing/google/connect → { authUrl } (owner). */
export async function connect(req, res, next) {
  try {
    assertRestaurantAccess(req, OWNER_ROLES);
    if (!gbp.isConfigured()) return res.status(503).json({ error: 'Google connection is not configured on the server yet.' });
    const { state, codeChallenge } = gbp.createOAuthState(req.params.restaurantId);
    return res.json({ authUrl: gbp.buildAuthUrl(state, codeChallenge) });
  } catch (err) { next(err); }
}

/** GET /marketing/google/callback (public — Google redirects here). */
export async function callback(req, res) {
  if (req.query.error) return res.redirect(settingsRedirect('denied'));
  const { code, state } = req.query;
  if (!code || !state) return res.redirect(settingsRedirect('error'));
  try {
    const { rid, verifier } = gbp.readOAuthState(state);
    const tokens = await gbp.exchangeCode(code, verifier);
    // Confirm Google actually granted the Business Profile scope before storing anything.
    if (!tokens.scope || !tokens.scope.includes('business.manage')) return res.redirect(settingsRedirect('scope_missing'));
    if (!tokens.refresh_token) return res.redirect(settingsRedirect('no_refresh'));
    const restaurant = await Restaurant.findById(rid);
    if (!restaurant) return res.redirect(settingsRedirect('error'));
    gbp.storeConnection(restaurant, { refreshToken: tokens.refresh_token, scope: tokens.scope });
    await restaurant.save();
    return res.redirect(settingsRedirect('connected'));
  } catch {
    return res.redirect(settingsRedirect('error'));
  }
}

/** GET /:rid/marketing/google/status (owner). Never returns tokens. */
export async function status(req, res, next) {
  try {
    assertRestaurantAccess(req, OWNER_ROLES);
    const r = await Restaurant.findById(req.params.restaurantId).select('settings.marketing.googleBusiness').lean();
    const gb = r?.settings?.marketing?.googleBusiness || {};
    return res.json({
      configured: gbp.isConfigured(),
      connected: !!gb.connected,
      locationTitle: gb.locationTitle || '',
      locationName: gb.locationName || '',
      connectedAt: gb.connectedAt || null,
    });
  } catch (err) { next(err); }
}

/** GET /:rid/marketing/google/locations (owner) — list the connected profile's locations. */
export async function locations(req, res, next) {
  try {
    assertRestaurantAccess(req, OWNER_ROLES);
    const restaurant = await Restaurant.findById(req.params.restaurantId).select('settings.marketing.googleBusiness');
    const refresh = gbp.getRefreshToken(restaurant);
    if (!refresh) return res.status(400).json({ error: 'Google is not connected.' });
    const accessToken = await gbp.refreshAccessToken(refresh);
    const data = await gbp.listLocations(accessToken);
    return res.json(data);
  } catch (err) {
    // Surface Google access/quota errors (e.g. Business Profile API not yet allowlisted) instead of a generic 500.
    if (err.status && err.status !== 500) {
      return res.status(err.status).json({ error: err.message, google: err.googleError || undefined });
    }
    next(err);
  }
}

/** POST /:rid/marketing/google/link-location { name, title } (owner). */
export async function linkLocation(req, res, next) {
  try {
    assertRestaurantAccess(req, OWNER_ROLES);
    const { name, title } = req.body || {};
    if (!name) return res.status(400).json({ error: 'name required' });
    const restaurant = await Restaurant.findById(req.params.restaurantId);
    const gb = restaurant?.settings?.marketing?.googleBusiness;
    if (!gb?.connected) return res.status(400).json({ error: 'Google is not connected.' });
    gb.locationName = String(name).slice(0, 200);
    gb.locationTitle = String(title || '').slice(0, 200);
    await restaurant.save();
    return res.json({ ok: true, locationName: gb.locationName, locationTitle: gb.locationTitle });
  } catch (err) { next(err); }
}

/** POST /:rid/marketing/google/disconnect (owner) — revoke at Google, then clear locally. */
export async function disconnect(req, res, next) {
  try {
    assertRestaurantAccess(req, OWNER_ROLES);
    const restaurant = await Restaurant.findById(req.params.restaurantId);
    const refresh = gbp.getRefreshToken(restaurant);
    if (refresh) await gbp.revokeToken(refresh);
    gbp.clearConnection(restaurant);
    await restaurant.save();
    return res.json({ ok: true });
  } catch (err) { next(err); }
}
