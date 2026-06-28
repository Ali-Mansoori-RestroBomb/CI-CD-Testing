import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import { buildKdsPlan } from '../services/kitchen/kdsPlan.js';
import prepStats from '../services/kitchen/prepStats.instance.js';
import { predictReadyAt, DEFAULT_ITEM_PREP_SEC } from '../services/kitchen/predictEta.js';
import { etaConfidence } from '../services/kitchen/prepMath.js';
import { computeCookNext } from '../services/kitchen/cookNext.js';
import { computeAlerts } from '../services/kitchen/alerts.js';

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
    let predictedReadyById = {};
    let cookNextById = {};
    let alerts = [];
    if (restaurant?.settings?.kds?.mode === 'smart') {
      const now = Date.now();
      // Per-item seed from menu prep times (minutes -> seconds), default 600s.
      const menuRows = await MenuItem.find({ restaurantId }).select('prepTime').lean();
      const seedMap = new Map(menuRows.map((m) => [String(m._id), (m.prepTime != null ? m.prepTime : 10) * 60]));
      const seedSecFor = (id) => seedMap.get(String(id)) ?? DEFAULT_ITEM_PREP_SEC;
      const prepSecFor = await prepStats.getPrepSecMap(restaurantId, seedSecFor);
      const sampleCountFor = await prepStats.getSampleCounts(restaurantId);
      // Queue position by created time among the active set.
      const sorted = [...orders].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
      sorted.forEach((order, idx) => {
        const readyAtMs = predictReadyAt({ order, prepSecFor, queueAhead: idx, concurrency: restaurant?.settings?.kds?.prepConcurrency, now });
        const minSamples = (order.items || [])
          .filter((it) => it.menuItemId != null)
          .reduce((min, it) => Math.min(min, sampleCountFor(it.menuItemId)), Infinity);
        predictedReadyById[String(order._id)] = {
          readyAtMs,
          confidence: etaConfidence(Number.isFinite(minSamples) ? minSamples : 0),
        };
      });
      cookNextById = computeCookNext(orders, { predictedReadyById, now }).byOrderId;
      alerts = computeAlerts(orders, { predictedReadyById, now, thresholds: restaurant?.settings?.kds?.alertThresholds });
    }
    const plan = buildKdsPlan({ orders, restaurant: restaurant || {}, now: Date.now(), predictedReadyById, cookNextById, alerts });
    res.json(plan);
  } catch (err) {
    next(err);
  }
}
