/**
 * Brain controller — pulse, etc. Proxies to FastAPI brain service.
 */

import { brain } from '../services/brainClient.js';

function assertOwnerAccess(req) {
  const restaurantId = req.params.restaurantId;
  if (req.user.role !== 'owner' || req.user.restaurantId !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

export async function getPulse(req, res, next) {
  try {
    const restaurantId = assertOwnerAccess(req);
    const dateStr = req.query.date;

    const data = await brain.pulse(restaurantId, dateStr);

    if (!data) {
      return res.json({
        date: new Date().toISOString().slice(0, 10),
        highlights: [],
        predictions: [],
        alerts: [],
        actions: [],
        inventory_warnings: [],
        summary: null,
      });
    }

    res.json(data);
  } catch (err) {
    next(err);
  }
}
