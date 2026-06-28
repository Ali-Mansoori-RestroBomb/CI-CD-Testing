import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';
import { buildKdsPlan } from '../services/kitchen/kdsPlan.js';

const ACTIVE_STATUSES = ['received', 'preparing', 'ready', 'out_for_delivery'];

/** GET /restaurants/:restaurantId/kds/plan — the Normal-mode board snapshot. */
export async function getKdsPlan(req, res, next) {
  try {
    const { restaurantId } = req.params;
    if (String(req.user?.restaurantId) !== String(restaurantId)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const [orders, restaurant] = await Promise.all([
      Order.find({ restaurantId, status: { $in: ACTIVE_STATUSES } })
        .sort({ createdAt: 1 })
        .limit(200)
        .lean(),
      Restaurant.findById(restaurantId)
        .select('segment settings.kds settings.deliveryEnabled settings.takeawayEnabled settings.roomServiceEnabled')
        .lean(),
    ]);
    const plan = buildKdsPlan({ orders, restaurant: restaurant || {}, now: Date.now() });
    res.json(plan);
  } catch (err) {
    next(err);
  }
}
