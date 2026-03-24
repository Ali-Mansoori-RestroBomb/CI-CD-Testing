import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';

/**
 * Counter queue: orders ahead with lower token today in restaurant timezone.
 * Aligns with daily token reset (same local date as DailyCounter date key).
 */
export async function getCounterQueuePosition(restaurantId, tokenNumber, timeZone = 'Asia/Kolkata') {
  if (tokenNumber == null || tokenNumber === undefined) {
    return { position: 0, estimatedMinutes: 0 };
  }
  const todayStr = new Date().toLocaleDateString('en-CA', { timeZone });
  const position = await Order.countDocuments({
    restaurantId,
    status: { $in: ['received', 'preparing'] },
    orderType: 'counter',
    tokenNumber: { $lt: tokenNumber },
    $expr: {
      $eq: [{ $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: timeZone } }, todayStr],
    },
  });
  return { position, estimatedMinutes: position * 3 };
}

export async function enrichOrderPayloadWithQueuePosition(payload) {
  const p = payload?.toObject ? payload.toObject() : { ...payload };
  if (p.orderType !== 'counter' || p.tokenNumber == null) {
    return p;
  }
  let tz = 'Asia/Kolkata';
  if (p.restaurantId) {
    const r = await Restaurant.findById(p.restaurantId).select('settings.timezone').lean();
    if (r?.settings?.timezone) tz = r.settings.timezone;
  }
  p.queuePosition = await getCounterQueuePosition(p.restaurantId, p.tokenNumber, tz);
  return p;
}
