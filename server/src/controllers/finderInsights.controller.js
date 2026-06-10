// server/src/controllers/finderInsights.controller.js
import { getFinderAdmin, postFinderAdmin } from '../services/brainClient.js';

// makeHandler(fetcher, brainPath) — fetcher(path) returns brain JSON or null.
// Exported factory keeps the proxy testable without a live brain.
export function makeHandler(fetcher, brainPath = '/finder/admin/overview') {
  return async function handler(req, res, next) {
    try {
      const days = Math.max(1, Math.min(90, parseInt(req.query.days, 10) || 30));
      const data = await fetcher(`${brainPath}?days=${days}`);
      if (data === null) return res.status(502).json({ error: 'Finder brain unavailable' });
      return res.json(data);
    } catch (err) {
      return next(err);
    }
  };
}

export const overview         = makeHandler(getFinderAdmin, '/finder/admin/overview');
export const demandGap        = makeHandler(getFinderAdmin, '/finder/admin/demand-gap');
export const restaurantDemand = makeHandler(getFinderAdmin, '/finder/admin/restaurant-demand');
export const searchIntel      = makeHandler(getFinderAdmin, '/finder/admin/search-intel');
export const conciergeGroup   = makeHandler(getFinderAdmin, '/finder/admin/concierge-group');
export const funnel           = makeHandler(getFinderAdmin, '/finder/admin/funnel');

// ── Demand-receipt dashboard (Phase 4) ───────────────────────────────────────
// makeHandler is not used here because these endpoints take different params
// (week_start / weeks) rather than the `days` window the existing tabs use.

export async function receiptFunnel(req, res, next) {
  try {
    const qs = req.query.week_start ? `?week_start=${encodeURIComponent(req.query.week_start)}` : '';
    const data = await getFinderAdmin(`/finder/admin/receipt-funnel${qs}`);
    if (data === null) return res.status(502).json({ error: 'Finder brain unavailable' });
    return res.json(data);
  } catch (err) {
    return next(err);
  }
}

export async function areaTrend(req, res, next) {
  try {
    const weeks = Math.max(1, Math.min(26, parseInt(req.query.weeks, 10) || 8));
    const data = await getFinderAdmin(`/finder/admin/area-trend?weeks=${weeks}`);
    if (data === null) return res.status(502).json({ error: 'Finder brain unavailable' });
    return res.json(data);
  } catch (err) {
    return next(err);
  }
}

// ── Push / marketing ──────────────────────────────────────────────────────
// Subscriber count + the "send a push" broadcast command, proxied to the brain.
export async function pushStats(req, res, next) {
  try {
    const data = await getFinderAdmin('/finder/admin/push/stats');
    if (data === null) return res.status(502).json({ error: 'Finder brain unavailable' });
    return res.json(data);
  } catch (err) {
    return next(err);
  }
}

export async function pushBroadcast(req, res, next) {
  try {
    const { title, body = '', url = '/', icon, topic, tag } = req.body || {};
    if (!title || !String(title).trim()) return res.status(400).json({ error: 'title is required' });
    const data = await postFinderAdmin('/finder/admin/push/broadcast', { title, body, url, icon, topic, tag });
    if (data === null) return res.status(502).json({ error: 'Finder brain unavailable' });
    return res.json(data);
  } catch (err) {
    return next(err);
  }
}
