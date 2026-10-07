import { stationForItem } from '../../utils/kotRouting.js';
import { isItemVoided } from '../sessionBill.service.js';

/**
 * What a tap on the unified kitchen board does to an order — pure, so the
 * controller can apply it with one conditional write and retry on conflict.
 * Spec: docs/superpowers/specs/2026-10-07-unified-kds-design.md §2.1, §2.4.
 */
export class KdsTapError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const KITCHEN_OPEN = new Set(['received', 'preparing']);
const LEFT_KITCHEN = new Set(['served', 'delivered', 'cancelled', 'out_for_delivery']);

const clone = (o) => ({
  items: (o.items || []).map((it) => ({ ...it })),
  waveProgress: o.waveProgress?.length ? o.waveProgress.map((w) => ({ ...w })) : o.waveProgress,
});

function resolveTargets(items, itemIndexes) {
  const live = items.map((it, i) => (isItemVoided(it) ? null : i)).filter((i) => i != null);
  if (itemIndexes === 'all') return live;
  if (!Array.isArray(itemIndexes) || itemIndexes.length === 0) {
    throw new KdsTapError(400, 'bad_items', 'Pick at least one item');
  }
  for (const i of itemIndexes) {
    if (!Number.isInteger(i) || !items[i] || isItemVoided(items[i])) {
      throw new KdsTapError(400, 'bad_items', 'That item is not on this order any more');
    }
  }
  return [...new Set(itemIndexes)];
}

const activeWave = (waves) => (waves?.length ? waves.find((w) => w.status === 'active') || null : null);
/** A line with no course rides with whichever course is active. */
const inCourse = (item, wave) => !item.courseOrder || item.courseOrder === wave.courseOrder;
const isDone = (it) => (it.preparedQty || 0) >= (it.quantity || 1);

/**
 * `rail` — whether the store's course rail (settings.kitchen.railModeEnabled) is
 * on. Course rules apply only then: an order still carrying `waveProgress` from
 * before the owner switched the rail off is one plain ticket, exactly as the
 * board shows it — otherwise its later-course lines would be untappable on a
 * board that no longer shows courses, and the order could never finish.
 *
 * `touched` is only the lines THIS tap moved (not done before it) — the board
 * offers Undo for exactly that set, so a line ticked earlier (by another tap,
 * another screen, a batch) can never be wiped by this tap's Undo.
 *
 * 'all' always finishes what is in scope, even when nothing is left to tick: a
 * card whose last un-ticked line was voided (or a rail course whose remaining
 * lines are all done/voided) has nothing to tap, and "All done" is how it moves
 * on — to ready, or to the next course. Only an 'all' that would change nothing
 * at all is refused.
 */
export function applyDone(order, { itemIndexes, station = null, stations = [], now = new Date(), rail = true }) {
  if (!KITCHEN_OPEN.has(order.status)) {
    throw new KdsTapError(409, 'order_left_kitchen', 'This order has already left the kitchen');
  }
  const { items, waveProgress } = clone(order);
  let targets = resolveTargets(items, itemIndexes);
  if (station) targets = targets.filter((i) => stationForItem(items[i], stations)?.name === station);

  const courses = rail && waveProgress?.length > 0;
  const wave = courses ? activeWave(waveProgress) : null;
  if (courses) {
    if (!wave) throw new KdsTapError(409, 'not_current_course', 'The next course has not been sent to the kitchen yet');
    if (itemIndexes !== 'all' && targets.some((i) => !inCourse(items[i], wave))) {
      throw new KdsTapError(409, 'not_current_course', 'That item is in a later course');
    }
    targets = targets.filter((i) => inCourse(items[i], wave));
  }
  if (itemIndexes !== 'all' && targets.length === 0) throw new KdsTapError(400, 'bad_items', 'Nothing to mark done here');

  // From the PRE-tap items: a line already done is not this tap's to undo.
  const touched = targets.filter((i) => !isDone(items[i]));
  for (const i of touched) items[i].preparedQty = items[i].quantity || 1;

  let waveFinished = false;
  if (wave && items.every((it, i) => isItemVoided(it) || !inCourse(it, wave) || isDone(items[i]))) {
    wave.status = 'done_cooking';
    wave.completedAt = now;
    waveFinished = true;
  }

  const allDone = items.every((it) => isItemVoided(it) || isDone(it));
  if (itemIndexes === 'all' && touched.length === 0 && !waveFinished && !allDone) {
    throw new KdsTapError(400, 'bad_items', 'Nothing to mark done here');
  }
  const out = {
    items, waveProgress, touched,
    status: order.status, readyAt: order.readyAt ?? null, preparingAt: order.preparingAt ?? null, becameReady: false,
  };
  if (allDone) {
    out.status = 'ready';
    out.readyAt = now;
    out.becameReady = true;
  } else if (order.status === 'received') {
    out.status = 'preparing';
    out.preparingAt = now;
  }
  return out;
}

/** `rail` as in applyDone: course rules (wave reopen, already-fired refusal) only when the rail is on. */
export function applyUndo(order, { itemIndexes, now = new Date(), rail = true }) {
  if (LEFT_KITCHEN.has(order.status)) {
    throw new KdsTapError(409, 'order_left_kitchen', 'This order has already left the kitchen — it cannot be undone');
  }
  if (order.status === 'ready' && (order.source === 'swiggy' || order.source === 'zomato')) {
    throw new KdsTapError(409, 'aggregator_ready', 'Swiggy/Zomato has already been told this order is ready');
  }
  const { items, waveProgress } = clone(order);
  const targets = resolveTargets(items, itemIndexes);
  for (const i of targets) {
    const it = items[i];
    if (rail && waveProgress?.length && it.courseOrder) {
      const w = waveProgress.find((x) => x.courseOrder === it.courseOrder);
      if (w?.status === 'served') {
        throw new KdsTapError(409, 'course_already_fired', 'The next course has already been sent — this one cannot be undone');
      }
      if (w?.status === 'done_cooking') { w.status = 'active'; w.completedAt = null; }
    }
    it.preparedQty = 0;
  }
  const leftReady = order.status === 'ready';
  return {
    items, waveProgress, touched: targets, leftReady,
    status: leftReady ? 'preparing' : order.status,
    readyAt: leftReady ? null : (order.readyAt ?? null),
  };
}
