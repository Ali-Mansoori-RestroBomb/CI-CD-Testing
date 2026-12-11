/**
 * Kitchen rail mode: turn an order's items into course "waves", the first of
 * which fires immediately and the rest queue behind it.
 *
 * Extracted from order.controller.js so the Flash POS round path can rebuild
 * waves after appending items without importing the controller.
 */
export function buildWaveProgress(orderItems, kitchenSettings) {
  const courseSet = new Set();
  for (const item of orderItems) {
    if (item.courseOrder) courseSet.add(item.courseOrder);
  }
  if (courseSet.size === 0) return undefined;
  const sorted = [...courseSet].sort((a, b) => a - b);
  const stations = kitchenSettings?.stations || [];
  const now = new Date();
  return sorted.map((co, i) => {
    const itemForCourse = orderItems.find((it) => it.courseOrder === co && it.stationName);
    let station = itemForCourse?.stationName || null;
    if (!station && stations.length > 0) {
      const match = stations.find((s) => s.courseOrders?.includes(co));
      if (match) station = match.name;
    }
    return {
      courseOrder: co,
      stationName: station || undefined,
      status: i === 0 ? 'active' : 'queued',
      firedAt: i === 0 ? now : undefined,
    };
  });
}
