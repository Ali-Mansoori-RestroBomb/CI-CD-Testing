/**
 * Deterministic bottleneck / overload alerts — pure, no I/O.
 * Signals: queue depth (active orders), overdue cluster (predicted-late), hot item
 * (one menu item flooding the queue). Thresholds are tunable per restaurant.
 */

export const DEFAULT_ALERT_THRESHOLDS = { queueDepth: 6, overdue: 2, hotItem: 5 };

const ACTIVE = new Set(['received', 'preparing']);

export function computeAlerts(orders, { predictedReadyById = {}, now = Date.now(), thresholds = {} } = {}) {
  const t = { ...DEFAULT_ALERT_THRESHOLDS, ...thresholds };
  const active = (orders || []).filter((o) => ACTIVE.has(o.status));
  const alerts = [];

  // 1. Queue depth
  if (active.length >= t.queueDepth) {
    alerts.push({
      id: 'overload',
      type: 'overload',
      severity: active.length >= t.queueDepth * 1.5 ? 'urgent' : 'warn',
      message: `${active.length} orders in the queue — kitchen is deep`,
    });
  }

  // 2. Overdue cluster (predicted ready time already passed)
  const overdue = active.filter((o) => {
    const p = predictedReadyById[String(o._id)];
    return p && p.readyAtMs != null && p.readyAtMs <= now;
  });
  if (overdue.length >= t.overdue) {
    alerts.push({
      id: 'overdue',
      type: 'overdue',
      severity: 'urgent',
      message: `${overdue.length} orders running late`,
    });
  }

  // 3. Hot item (most-queued units across active orders)
  const counts = new Map();
  for (const o of active) {
    for (const it of (o.items || [])) {
      if (it.menuItemId == null || !(it.quantity > 0)) continue;
      const k = String(it.menuItemId);
      const e = counts.get(k) || { name: it.name, qty: 0 };
      e.qty += it.quantity;
      counts.set(k, e);
    }
  }
  let hottest = null;
  for (const e of counts.values()) {
    if (!hottest || e.qty > hottest.qty) hottest = e;
  }
  if (hottest && hottest.qty >= t.hotItem) {
    alerts.push({
      id: 'hotitem',
      type: 'hotitem',
      severity: 'warn',
      message: `${hottest.qty}× ${hottest.name} queued — batch them`,
    });
  }

  return alerts;
}
