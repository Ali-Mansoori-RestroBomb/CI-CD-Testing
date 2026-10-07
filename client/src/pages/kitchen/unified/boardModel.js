/**
 * Pure model of the unified kitchen board (spec 2026-10-07-unified-kds-design).
 * Order of cards = order of input (the server sends oldest first and the board
 * must not re-sort: a card moving under an air-mouse pointer is how a tap lands
 * on the wrong ticket).
 */
const isVoided = (it) => it?.billAdjustment?.voided === true;
const isDone = (it) => (it.preparedQty || 0) >= (it.quantity || 1);
const KITCHEN = new Set(['received', 'preparing']);

function railInfo(order, railMode, bufferMin) {
  const waves = railMode && order.waveProgress?.length ? order.waveProgress : null;
  if (!waves) return { active: null, waiting: null };
  const active = waves.find((w) => w.status === 'active') || null;
  if (active) return { active, waiting: null };
  const cooked = waves.find((w) => w.status === 'done_cooking');
  const next = waves.find((w) => w.status === 'queued');
  if (cooked && next && cooked.completedAt) {
    return { active: null, waiting: { courseOrder: next.courseOrder, firesAt: Date.parse(cooked.completedAt) + bufferMin * 60000 } };
  }
  return { active: null, waiting: null };
}

/**
 * Ready orders leave the strip readyClearMinutes after readyAt — the same rule
 * the server applies to the board read (services/kds/kdsBoard.js), applied here
 * too so the strip clears on the board's own clock instead of waiting for the
 * next fetch. `now` is injected so the board can re-run this on a timer.
 */
function stillReady(order, s, now) {
  if (s.serveStep === true) return true;
  const at = Date.parse(order.readyAt || order.updatedAt || order.createdAt || '');
  if (!Number.isFinite(at)) return true;
  const clearMin = Number(s.readyClearMinutes) > 0 ? Number(s.readyClearMinutes) : 3;
  return at + clearMin * 60000 > now;
}

export function buildBoard(orders, { settings, station = 'All', railMode = false, autoFireBufferMinutes = 3, now = Date.now() } = {}) {
  const s = settings || {};
  const stationSet = new Set();
  const cards = [];
  const ready = [];

  for (const order of orders || []) {
    if (order.status === 'ready') { if (stillReady(order, s, now)) ready.push(order); continue; }
    if (!KITCHEN.has(order.status)) continue;
    const { active, waiting } = railInfo(order, railMode, autoFireBufferMinutes);
    const rows = [];
    (order.items || []).forEach((it, index) => {
      if (isVoided(it)) return;
      if (it.kdsStation) stationSet.add(it.kdsStation);
      if (station !== 'All' && it.kdsStation !== station) return;
      const inCourse = !active || !it.courseOrder || it.courseOrder === active.courseOrder;
      const done = isDone(it);
      rows.push({
        index, name: it.name, variantLabel: it.variantLabel || '', instructions: it.instructions || '',
        quantity: it.quantity || 1, done, tappable: !done && inCourse && !waiting, station: it.kdsStation || null,
      });
    });
    if (rows.length === 0) continue;
    // canFinish: "All done" has something to do. Either a row is tappable, or
    // nothing is left to tick but the order / active course is still open (its
    // last un-ticked line was voided) — the server's 'all' then moves it on to
    // ready or the next course. Without this the card froze with no button.
    // Judged over the WHOLE order (every station), because a station tab's
    // 'all' only finishes the order when every station is done.
    const anyTappable = rows.some((r) => r.tappable);
    const scopeDone = (order.items || []).every((it) => isVoided(it) || isDone(it)
      || (active && it.courseOrder && it.courseOrder !== active.courseOrder));
    const canFinish = !waiting && (anyTappable || scopeDone);
    cards.push({ order, rows, waitingCourse: waiting, canFinish });
  }

  let batch = [];
  if (s.batchSameItems) {
    const groups = new Map();
    for (const card of cards) {
      for (const row of card.rows) {
        if (!row.tappable) continue;
        const item = card.order.items[row.index];
        const key = `${item.menuItemId || item.name}_${item.variantKey || ''}`;
        if (!groups.has(key)) groups.set(key, { key, name: row.name, variantLabel: row.variantLabel, total: 0, entries: [], orders: new Set() });
        const g = groups.get(key);
        g.total += row.quantity;
        g.orders.add(String(card.order._id));
        g.entries.push({ orderId: card.order._id, itemIndex: row.index, label: card.order.tokenNumber != null ? `#${card.order.tokenNumber}` : card.order.orderNumber });
      }
    }
    batch = [...groups.values()].filter((g) => g.orders.size >= 2).map(({ orders: _o, ...g }) => g);
  }

  return {
    cards, ready, batch,
    stations: s.stationSplit === false ? [] : [...stationSet].sort(),
  };
}
