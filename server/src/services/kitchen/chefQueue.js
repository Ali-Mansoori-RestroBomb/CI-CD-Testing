/**
 * Chotu K1 (#174): what each chef is cooking, and what is waiting behind it.
 *
 * One entry per order + station, held by the chef Chotu asked about it. The
 * oldest open entry is in progress; the rest wait in punch order; closing the
 * in-progress one moves the next up. K2 arranges work around this, so it only
 * records — it never decides who cooks what.
 *
 * Pure apart from the injected store (chefQueueStore.js in production, an array
 * in tests). The store enforces the two hard rules — one row per order+station,
 * one in_progress per chef — so a race here is lost quietly, never doubled.
 *
 * Writes fail soft: they run on the punch path and the "ho gaya" path, and a
 * queue that could not be written must never cost an order or a ready notice.
 */

const DONE = new Set(['ready', 'served', 'delivered']);
const CANCELLED = new Set(['cancelled', 'rejected']);
const OUTCOMES = new Set(['done', 'cancelled', 'skipped']);

/** Order status → how its queue entries close. null means "still cooking". */
export function outcomeForStatus(status) {
  if (DONE.has(status)) return 'done';
  if (CANCELLED.has(status)) return 'cancelled';
  return null;
}

const view = (e) => ({
  id: e.id,
  orderId: e.orderId,
  stationName: e.stationName,
  label: e.label ?? null,
  items: e.items || [],
  itemIds: e.itemIds || [],
  enqueuedAt: e.enqueuedAt,
  startedAt: e.startedAt ?? null,
  pausedAt: e.pausedAt ?? null,
});

/** Open entries (already in seq order) → one { chefId, inProgress, waiting } per chef. */
function groupByChef(entries) {
  const byChef = new Map();
  for (const e of entries) {
    const q = byChef.get(e.chefId) || { chefId: e.chefId, inProgress: null, waiting: [] };
    if (e.state === 'in_progress') q.inProgress = view(e);
    else q.waiting.push(view(e));
    byChef.set(e.chefId, q);
  }
  return [...byChef.values()];
}

export function createChefQueue({ store, now = () => Date.now(), log = console, onPromoted = null }) {
  const soft = (what, fallback, fn) => async (...args) => {
    try {
      return await fn(...args);
    } catch (err) {
      log.error(`[chef-queue] ${what} failed:`, err.message);
      return fallback;
    }
  };

  // K2 (#175): tell someone a dish just moved up. Fire-and-forget on purpose —
  // promote runs inside "ho gaya", and the ready flip must never wait on a whisper.
  const notify = (entry) => {
    if (!onPromoted) return;
    Promise.resolve()
      .then(() => onPromoted(entry))
      .catch((err) => log.error('[chef-queue] onPromoted failed:', err.message));
  };

  // Bounded: each pass either moves an entry up, finds the slot taken, or skips
  // one entry that was closed under it. Five is more than any real race needs.
  // `justEnqueued` is the ticket enqueue just inserted: it starting at once is
  // not news to the chef, so it is not announced.
  async function promoteRaw(
  restaurantId,
  chefId,
  { justEnqueued = null, promotionReason = null } = {},
) {
    for (let i = 0; i < 5; i += 1) {
      if (await store.findInProgress(restaurantId, chefId)) return null;
      const next = await store.findFirstWaiting(restaurantId, chefId);
      if (!next) return null;
      const startedAt = new Date(now());
      const res = await store.markInProgress(next.id, startedAt);
      if (res === 'ok') {
        const fresh = justEnqueued
          && next.orderId === justEnqueued.orderId && next.stationName === justEnqueued.stationName;
        if (!fresh) {
  notify({
    ...view(next),
    restaurantId,
    chefId,
    startedAt,
    promotionReason,
  });
}
        return next.id;
      }
      if (res === 'taken') return null; // another close won — that is the point of the index
      // 'gone': closed between our read and our write; look again.
    }
    return null;
  }

  async function enqueueRaw(t) {
    if (!t?.restaurantId || !t?.chefId || !t?.orderId || !t?.stationName) return false;
    const restaurantId = String(t.restaurantId);
    const chefId = String(t.chefId);
    const ts = now();
    const inserted = await store.insertWaiting({
      restaurantId,
      chefId,
      orderId: String(t.orderId),
      stationName: t.stationName,
      items: (t.items || []).map((i) => ({ name: i.name, qty: i.qty })),
      itemIds: (t.itemIds || []).map(String),
      label: t.label ?? null,
      // Time-based with gaps on purpose: K2 slots a dish between two entries.
      seq: ts,
      enqueuedAt: new Date(ts),
    });
    await promoteRaw(restaurantId, chefId, { justEnqueued: { orderId: String(t.orderId), stationName: t.stationName } });
    return inserted;
  }

  async function closeStationRaw({ orderId, stationName }, outcome) {
    if (!OUTCOMES.has(outcome) || !orderId || !stationName) return false;
    const closed = await store.closeOne({ orderId: String(orderId), stationName }, outcome, new Date(now()));
    if (!closed) return false;
    await promoteRaw(closed.restaurantId, closed.chefId, {
  promotionReason: outcome,});
    return true;
  }

async function pauseStationRaw({ orderId, stationName }) {
  if (!orderId || !stationName) return false;

  const paused = await store.pauseOne(
    { orderId: String(orderId), stationName },
    new Date(now()),
  );

  return !!paused;
}

async function resumeStationRaw({ orderId, stationName }) {
  if (!orderId || !stationName) return false;

  const resumed = await store.resumeOne({
    orderId: String(orderId),
    stationName,
  });

  return !!resumed;
}

  async function closeOrderRaw({ orderId }, outcome) {
    if (!OUTCOMES.has(outcome) || !orderId) return 0;
    const closed = await store.closeAllForOrder(String(orderId), outcome, new Date(now()));
    const chefs = new Map(closed.map((c) => [`${c.restaurantId}:${c.chefId}`, c]));
    for (const c of chefs.values()) await promoteRaw(c.restaurantId, c.chefId);
    return closed.length;
  }

  async function queuesFor(restaurantId, chefId = null) {
    return groupByChef(await store.listOpen(String(restaurantId), chefId ? String(chefId) : null));
  }

  async function queueFor(restaurantId, chefId) {
    const [q] = await queuesFor(restaurantId, chefId);
    return q || { chefId: String(chefId), inProgress: null, waiting: [] };
  }

  return {
    enqueue: soft('enqueue', false, enqueueRaw),
    promote: soft('promote', null, promoteRaw),
    closeStation: soft('closeStation', false, closeStationRaw),
    skipStation: soft(
  'skipStation',
  false,
  (args) => closeStationRaw(args, 'skipped'),
),
    pauseStation: soft('pauseStation', false, pauseStationRaw),
    resumeStation: soft('resumeStation', false, resumeStationRaw),
    closeOrder: soft('closeOrder', 0, closeOrderRaw),
    queueFor,
    queuesFor,
  };
}
