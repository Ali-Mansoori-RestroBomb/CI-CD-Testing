// client/src/pages/kitchen/kitchenUtils.js
export const STATUS_FLOW = ['received', 'preparing', 'ready', 'served'];
export const STATUS_FLOW_DELIVERY = ['received', 'preparing', 'ready', 'out_for_delivery', 'delivered'];
export const DEFAULT_ETA_MIN = 15;
export const TICK_MS = 10000;
export const WARN_MINUTES = 5;

export function getCourseLabels(labels) {
  return { 1: labels.starters, 2: labels.mainCourse, 3: labels.riceBread, 4: labels.desserts, 5: labels.beverages };
}

export function getExpectedReadyAt(order) {
  const created = new Date(order.createdAt).getTime();
  const etaMin = order.estimatedTime != null ? Number(order.estimatedTime) : DEFAULT_ETA_MIN;
  return created + etaMin * 60 * 1000;
}

export function getMinutesRemaining(order, now = Date.now()) {
  return Math.floor((getExpectedReadyAt(order) - now) / 60000);
}

export function sortByUrgency(orders) {
  const now = Date.now();
  return [...orders].sort((a, b) => {
    const remA = getMinutesRemaining(a, now);
    const remB = getMinutesRemaining(b, now);
    const overdueA = remA <= 0 ? 1 : 0;
    const overdueB = remB <= 0 ? 1 : 0;
    if (overdueB !== overdueA) return overdueA - overdueB;
    if (remA !== remB) return remA - remB;
    return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  });
}

export function playOverdueBeep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = 800;
    osc.type = 'sine';
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.2);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.2);
  } catch (_) {}
}

/**
 * How long an order has been waiting, in a form a cook can read at a glance.
 * Past an hour it reads "5h 02m" rather than "302m" — a raw minute count on a
 * stale order is exactly why the ghosts on the board go unnoticed.
 */
export function elapsed(createdAt) {
  if (!createdAt) return '0m';
  const ms = Date.now() - new Date(createdAt).getTime();
  // A tablet whose clock runs ahead of the server must not show negative time.
  const min = Math.max(0, Math.floor(ms / 60000));
  if (min < 60) return `${min}m`;
  return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`;
}

/**
 * The wall-clock time the order landed, in the outlet's timezone — the number
 * staff match against the customer standing at the counter ("the 8:40 one").
 */
export function arrivedAt(createdAt, locale = undefined, timeZone = undefined) {
  if (!createdAt) return '';
  const d = new Date(createdAt);
  if (Number.isNaN(d.getTime())) return '';
  const opts = { hour: 'numeric', minute: '2-digit', hour12: true };
  try {
    return new Intl.DateTimeFormat(locale, { ...opts, timeZone }).format(d);
  } catch (_) {
    // Unusable timezone from restaurant settings — fall back to the device clock.
    return new Intl.DateTimeFormat(locale, opts).format(d);
  }
}

export function statusVariant(s) {
  return s === 'ready' ? 'success' : s === 'preparing' || s === 'received' ? 'warning' : 'info';
}

export function getNextStatus(current, orderType) {
  const flow = orderType === 'delivery' ? STATUS_FLOW_DELIVERY : STATUS_FLOW;
  // The kitchen's job ends at `ready` for a delivery run. Sending it out needs a
  // rider and belongs to dispatch (Orders page / SpotMap / the Fleet app), so the
  // KDS must not offer ready → out_for_delivery.
  if (orderType === 'delivery' && current === 'ready') return null;
  const i = flow.indexOf(current);
  return i < flow.length - 1 ? flow[i + 1] : null;
}

/** KDS headline: large daily token #, smaller internal ORD ref when both exist.
 *  Applies to ALL order types now that every order carries a daily token. */
export function kdsCounterDisplay(order) {
  if (!order) return null;
  const tok = order.tokenNumber;
  const ord = order.orderNumber;
  const hasTok = tok != null && String(tok).trim() !== '';
  if (!hasTok && (ord == null || String(ord).trim() === '')) {
    // A hub-origin order that has not yet drained to the cloud has no server-assigned
    // number at all (see hubOrders.js's mergeOps/applySynced) — its device reference
    // ("A-3") is the only thing to show until the drain lands and applySynced fills in
    // the real orderNumber, at which point this falls back to the branch below instead.
    // A cloud-fetched order always has at least one of tok/ord by the time the KDS ever
    // sees it, so this branch is unreachable off a hub origin.
    const ref = order.offline?.ref;
    if (ref) return { primary: ref, secondary: null };
    return { primary: '—', secondary: null };
  }
  return {
    primary: hasTok ? String(tok) : String(ord),
    secondary: hasTok && ord != null && String(ord).trim() !== '' ? String(ord) : null,
  };
}

export function buildBatchCards(orders) {
  const batches = new Map();
  for (const order of orders) {
    if (!order.activeWave) continue;
    for (const item of order.activeWave.items || []) {
      const key = `${item.menuItemId}_${order.activeWave.courseOrder}`;
      if (!batches.has(key)) {
        batches.set(key, {
          menuItemId: item.menuItemId,
          name: item.name,
          courseOrder: order.activeWave.courseOrder,
          courseLabel: order.activeWave.courseLabel,
          tables: [],
          orderIds: [],
          totalQty: 0,
        });
      }
      const b = batches.get(key);
      b.tables.push({ tableNumber: order.tableNumber, quantity: item.quantity, orderId: order._id });
      b.orderIds.push(order._id);
      b.totalQty += item.quantity;
    }
  }
  return [...batches.values()].filter((b) => b.tables.length >= 2);
}
