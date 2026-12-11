import Order from '../models/Order.js';

const HISTORICAL_ETA_SAMPLE = 20;
const PER_ITEM_MIN_SAMPLES = 3;

/**
 * Returns average cook minutes per menuItemId for recent completed orders.
 * Key = menuItemId.toString(), value = avg minutes (readyAt - preparingAt or createdAt).
 * Only includes items with at least PER_ITEM_MIN_SAMPLES data points.
 */
export async function getAverageCookMinutesByItem(restaurantId, menuItemIds = []) {
  if (!menuItemIds?.length) return {};
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const orders = await Order.find({
    restaurantId,
    status: { $in: ['served', 'delivered'] },
    readyAt: { $exists: true, $ne: null },
    createdAt: { $gte: cutoff },
  })
    .select('items createdAt readyAt preparingAt')
    .sort({ readyAt: -1 })
    .limit(100)
    .lean();
  const idSet = new Set(menuItemIds.map((id) => id?.toString()).filter(Boolean));
  const byItem = {};
  orders.forEach((o) => {
    const end = new Date(o.readyAt).getTime();
    const start = (o.preparingAt ? new Date(o.preparingAt) : new Date(o.createdAt)).getTime();
    const minutes = (end - start) / 60000;
    if (minutes <= 0 || minutes >= 120) return;
    (o.items || []).forEach((line) => {
      const id = line.menuItemId?.toString();
      if (!id || !idSet.has(id)) return;
      if (!byItem[id]) byItem[id] = [];
      byItem[id].push(minutes);
    });
  });
  const result = {};
  Object.keys(byItem).forEach((id) => {
    if (byItem[id].length >= PER_ITEM_MIN_SAMPLES) {
      const sum = byItem[id].reduce((a, b) => a + b, 0);
      result[id] = Math.round(sum / byItem[id].length);
    }
  });
  return result;
}

/** Returns average minutes from order received to ready for recent completed orders, or null if not enough data. */
export async function getAverageCookMinutes(restaurantId) {
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const orders = await Order.find({
    restaurantId,
    status: { $in: ['served', 'delivered'] },
    readyAt: { $exists: true, $ne: null },
    createdAt: { $gte: cutoff },
  })
    .select('createdAt readyAt preparingAt')
    .sort({ readyAt: -1 })
    .limit(HISTORICAL_ETA_SAMPLE)
    .lean();
  if (orders.length < 5) return null;
  const minutes = orders
    .map((o) => {
      const end = new Date(o.readyAt).getTime();
      const start = (o.preparingAt ? new Date(o.preparingAt) : new Date(o.createdAt)).getTime();
      return (end - start) / 60000;
    })
    .filter((m) => m > 0 && m < 120);
  if (minutes.length < 3) return null;
  const sum = minutes.reduce((a, b) => a + b, 0);
  return Math.round(sum / minutes.length);
}

/**
 * Cheap synchronous ETA (no DB) for the immediate punch response — just the
 * slowest item's prep time. Refine with calculateETA() off the critical path.
 */
export function quickETA(orderItemsWithPrepTime) {
  const prepTimes = (orderItemsWithPrepTime || []).map((i) => i.prepTime ?? 10);
  return prepTimes.length ? Math.max(...prepTimes) : 10;
}

export async function calculateETA(restaurantId, orderItemsWithPrepTime) {
  const prepTimes = orderItemsWithPrepTime.map((i) => i.prepTime ?? 10);
  const maxPrepTime = prepTimes.length ? Math.max(...prepTimes) : 10;
  const activeCount = await Order.countDocuments({
    restaurantId,
    status: { $in: ['received', 'preparing'] },
  });
  const menuItemIds = orderItemsWithPrepTime.map((i) => i.menuItemId).filter(Boolean);
  const [historicalAvg, perItemAvg] = await Promise.all([
    getAverageCookMinutes(restaurantId),
    menuItemIds.length ? getAverageCookMinutesByItem(restaurantId, menuItemIds) : Promise.resolve({}),
  ]);
  let baseMinutes = maxPrepTime;
  const perItemMinutes = menuItemIds
    .map((id) => perItemAvg[id?.toString()])
    .filter((m) => m != null && m > 0);
  if (perItemMinutes.length > 0) {
    const maxPerItem = Math.max(...perItemMinutes);
    baseMinutes = Math.max(maxPrepTime, maxPerItem);
  } else if (historicalAvg != null) {
    baseMinutes = Math.max(historicalAvg, maxPrepTime);
  }
  return Math.round(baseMinutes + activeCount * (historicalAvg != null || perItemMinutes.length > 0 ? 2 : 3));
}
