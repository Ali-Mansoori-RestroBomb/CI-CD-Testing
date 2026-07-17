import Restaurant from '../models/Restaurant.js';
import { buildMasterRegister } from '../services/masterRegister.service.js';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export async function getMasterRegister(req, res, next) {
  try {
    const { restaurantId } = req.params;
    if (String(req.user.restaurantId) !== String(restaurantId)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const month = String(req.query.month || '');
    if (!MONTH_RE.test(month)) {
      return res.status(400).json({ error: 'month must be YYYY-MM' });
    }
    const restaurant = await Restaurant.findById(restaurantId).select('settings').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    res.json(await buildMasterRegister(restaurantId, restaurant, month));
  } catch (err) { next(err); }
}
