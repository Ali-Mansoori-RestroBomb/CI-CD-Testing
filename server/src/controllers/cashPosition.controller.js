import { computeCashPosition } from '../services/cashPosition.service.js';

/** GET /restaurants/:restaurantId/reports/cash-position — running two-pool cash position. */
export async function getCashPosition(req, res, next) {
  try {
    const restaurantId = req.params.restaurantId || req.user?.restaurantId;
    const data = await computeCashPosition(restaurantId);
    res.json(data);
  } catch (err) { next(err); }
}
