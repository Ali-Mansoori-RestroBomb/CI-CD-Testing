import { stationForItem } from '../../utils/kotRouting.js';

const DEFAULTS = { readyClearMinutes: 3, batchSameItems: false, stationSplit: true, serveStep: false };
const BOARD_STATUSES = new Set(['received', 'preparing', 'ready']);

export const isUnifiedKds = (restaurant) => restaurant?.flags?.unifiedKds === true;

export function kdsSettings(restaurant) {
  return { ...DEFAULTS, ...(restaurant?.settings?.kitchen?.kds || {}) };
}

/**
 * The board's status clause, pushed into the Mongo query itself so a busy day's
 * pile of long-cleared ready orders is never read at all (and can never crowd a
 * live ticket out of the 200-order cap). Same rule as the in-memory clear in
 * `unifiedKitchenOrders` below: ready orders stay only while younger than
 * readyClearMinutes — measured from readyAt, or updatedAt for a ready order
 * that predates readyAt — and every ready order stays when serveStep is on.
 */
export function unifiedBoardStatusClause(restaurant, now = new Date()) {
  const s = kdsSettings(restaurant);
  if (s.serveStep) return { status: { $in: ['received', 'preparing', 'ready'] } };
  const cutoff = new Date(now.getTime() - s.readyClearMinutes * 60000);
  return {
    $or: [
      { status: { $in: ['received', 'preparing'] } },
      { status: 'ready', readyAt: { $gt: cutoff } },
      { status: 'ready', readyAt: null, updatedAt: { $gt: cutoff } },
    ],
  };
}

/**
 * The unified board's list: kitchen statuses only, OLDEST FIRST (cards must not
 * move under a pointer — no priority re-sort), ready orders gone once they have
 * sat readyClearMinutes (every screen clears at the same moment because the
 * server decides), and each line tagged with its station.
 */
export function unifiedKitchenOrders(orders, restaurant, now = new Date()) {
  const s = kdsSettings(restaurant);
  const stations = restaurant?.settings?.kitchen?.stations || [];
  const cutoff = now.getTime() - s.readyClearMinutes * 60000;
  return orders
    .filter((o) => BOARD_STATUSES.has(o.status))
    .filter((o) => {
      if (o.status !== 'ready' || s.serveStep) return true;
      const at = o.readyAt || o.updatedAt || o.createdAt;
      return at && new Date(at).getTime() > cutoff;
    })
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
    .map((o) => ({
      ...o,
      items: (o.items || []).map((it) => ({ ...it, kdsStation: stationForItem(it, stations)?.name ?? null })),
    }));
}
