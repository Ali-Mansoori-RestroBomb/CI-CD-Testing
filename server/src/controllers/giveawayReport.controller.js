import Restaurant from '../models/Restaurant.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';
import { resolveWindow } from './todayReport.controller.js';
import { buildGiveawayBreakdown } from '../services/giveawayReport.service.js';

/** GET /restaurants/:restaurantId/reports/giveaways?preset|from&to */
export async function getGiveawayReport(req, res, next) {
  try {
    const restaurantId = req.params.restaurantId;
    if (req.user?.restaurantId?.toString() !== restaurantId) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const restaurant = await Restaurant.findById(restaurantId)
      .select('settings.timezone settings.businessDayStart segment').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    const timezone = (req.query.tz && String(req.query.tz).trim()) || restaurant.settings?.timezone || 'Asia/Kolkata';
    const offset = businessDayOffsetMinutes(restaurant);
    const win = resolveWindow(req.query, timezone, offset);
    if (win.error) return res.status(400).json({ error: win.error });

    const data = await buildGiveawayBreakdown(restaurantId, win.start, win.end);
    res.json({ ...data, range: { from: win.fromYmd, to: win.toYmd, label: win.label } });
  } catch (e) { next(e); }
}
