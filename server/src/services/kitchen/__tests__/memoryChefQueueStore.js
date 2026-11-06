/**
 * Array-backed store with the same contract as chefQueueStore.js, including the
 * two unique rules Mongo enforces: one row per order+station, one in_progress
 * per chef. `beforeMark` lets a test slip a competing write in between a read
 * and a write, to exercise the race.
 */
export function createMemoryChefQueueStore({ beforeMark = async () => {} } = {}) {
  const rows = [];
  let n = 0;
  const OPEN = new Set(['waiting', 'in_progress']);
  const copy = (r) => (r ? { ...r, items: r.items.map((i) => ({ ...i })), itemIds: [...(r.itemIds || [])] } : null);
  const bySeq = (a, b) => a.seq - b.seq || a._n - b._n;

  return {
    rows,
    async insertWaiting(e) {
      if (rows.some((r) => r.restaurantId === e.restaurantId && r.orderId === e.orderId && r.stationName === e.stationName)) return false;
      rows.push({ ...e, itemIds: [...(e.itemIds || [])], id: `q${++n}`, _n: n, state: 'waiting', startedAt: null,  pausedAt: null, closedAt: null });
      return true;
    },
    async findInProgress(restaurantId, chefId) {
      return copy(rows.find((r) => r.restaurantId === restaurantId && r.chefId === chefId && r.state === 'in_progress'));
    },
    async findFirstWaiting(restaurantId, chefId) {
      return copy(rows.filter((r) => r.restaurantId === restaurantId && r.chefId === chefId && r.state === 'waiting').sort(bySeq)[0]);
    },
    async markInProgress(id, startedAt) {
      await beforeMark(id);
      const row = rows.find((r) => r.id === id);
      if (!row || row.state !== 'waiting') return 'gone';
      if (rows.some((r) => r.restaurantId === row.restaurantId && r.chefId === row.chefId && r.state === 'in_progress')) return 'taken';
      row.state = 'in_progress';
      row.startedAt = startedAt;
      return 'ok';
    },
async pauseOne({ orderId, stationName }, pausedAt) {
  const row = rows.find((r) =>
    r.orderId === orderId &&
    r.stationName === stationName &&
    r.state === 'in_progress' &&
    !r.pausedAt
  );
  if (!row) return null;
  row.pausedAt = pausedAt;
  return copy(row);
},

async resumeOne({ orderId, stationName }) {
  const row = rows.find((r) =>
    r.orderId === orderId &&
    r.stationName === stationName &&
    r.state === 'in_progress' &&
    r.pausedAt
  );
  if (!row) return null;
  row.pausedAt = null;
  return copy(row);
},
    async closeOne({ orderId, stationName }, outcome, closedAt) {
      const row = rows.find((r) => r.orderId === orderId && r.stationName === stationName && OPEN.has(r.state));
      if (!row) return null;
      row.state = outcome;
      row.closedAt = closedAt;
      return copy(row);
    },
    async closeAllForOrder(orderId, outcome, closedAt) {
      const open = rows.filter((r) => r.orderId === orderId && OPEN.has(r.state));
      for (const r of open) { r.state = outcome; r.closedAt = closedAt; }
      return open.map((r) => ({ restaurantId: r.restaurantId, chefId: r.chefId }));
    },
    async listOpen(restaurantId, chefId = null) {
      return rows
        .filter((r) => r.restaurantId === restaurantId && OPEN.has(r.state) && (!chefId || r.chefId === chefId))
        .sort(bySeq)
        .map(copy);
    },
  };
}
