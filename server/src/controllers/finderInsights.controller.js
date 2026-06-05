// server/src/controllers/finderInsights.controller.js
import { getFinderAdmin } from '../services/brainClient.js';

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
