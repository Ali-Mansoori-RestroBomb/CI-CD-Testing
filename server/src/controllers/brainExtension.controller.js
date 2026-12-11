/**
 * Brain extension endpoints — thin proxies to the Sling brain service.
 * Used by the Connect browser extension to surface intelligence without
 * requiring the full restaurant dashboard.
 *
 * All endpoints return 503 when the brain is unavailable (brain methods return null).
 */
import { brain } from '../services/brainClient.js';

/**
 * Asserts that the authenticated user belongs to the restaurant identified by
 * :rid in the URL.  requireOwnerOrManager only checks role + presence of a
 * restaurantId — it does NOT compare it against the URL param — so we must do
 * this check ourselves in every handler to prevent cross-tenant data leakage.
 *
 * Returns true when access is allowed, or writes a 403 response and returns
 * false when the user is attempting to access a foreign restaurant.
 */
function assertOwnRestaurant(req, res) {
  if (String(req.user?.restaurantId) !== String(req.params.rid)) {
    res.status(403).json({ error: 'Forbidden', code: 'FORBIDDEN' });
    return false;
  }
  return true;
}

export async function pulse(req, res) {
  if (!assertOwnRestaurant(req, res)) return;
  const data = await brain.pulse(req.params.rid);
  if (!data) return res.status(503).json({ error: 'brain_unavailable', code: 'BRAIN_DOWN' });
  res.json(data);
}

export async function alerts(req, res) {
  if (!assertOwnRestaurant(req, res)) return;
  const data = await brain.inventoryAlerts(req.params.rid);
  if (!data) return res.status(503).json({ error: 'brain_unavailable', code: 'BRAIN_DOWN' });
  res.json(data);
}

export async function forecast(req, res) {
  if (!assertOwnRestaurant(req, res)) return;
  const days = parseInt(req.query.days, 10) || 7;
  const data = await brain.forecast(req.params.rid, days);
  if (!data) return res.status(503).json({ error: 'brain_unavailable', code: 'BRAIN_DOWN' });
  res.json(data);
}

export async function ask(req, res) {
  if (!assertOwnRestaurant(req, res)) return;
  // brain.ask handles SSE headers + streaming internally
  await brain.ask(req.body, req, res);
}
