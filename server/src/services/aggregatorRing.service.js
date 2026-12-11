/**
 * Per-order notification timer.
 * - Emits tick events every tickMs via emit(restaurantId, eventName, payload)
 * - Fires onTimeout(orderId, restaurantId) at hardCapMs if not cancelled
 * - Cancel on any status transition out of pending_approval
 */

export function createRingService({
  emit,
  onTimeout,
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
  hardCapMs = 120_000,
  tickMs = 30_000,
} = {}) {
  const active = new Map(); // orderId → { timers: [], restaurantId }

  function safeEmit(restaurantId, event, payload) {
    try {
      emit(restaurantId, event, payload);
    } catch (err) {
      console.error(`aggregatorRing.emit(${event}) failed`, err);
    }
  }

  function tick(orderId, restaurantId, elapsed) {
    const secondsRemaining = Math.max(0, Math.floor((hardCapMs - elapsed) / 1000));
    safeEmit(restaurantId, 'aggregator:ring', {
      orderId,
      tick: Math.floor(elapsed / tickMs),
      secondsRemaining,
    });
  }

  function start(orderId, restaurantId) {
    if (active.has(orderId)) return;
    const timers = [];
    const state = { timers, restaurantId };
    active.set(orderId, state);

    tick(orderId, restaurantId, 0);

    for (let t = tickMs; t < hardCapMs; t += tickMs) {
      const elapsed = t;
      const handle = setTimeoutImpl(() => tick(orderId, restaurantId, elapsed), t);
      timers.push(handle);
    }

    const timeoutHandle = setTimeoutImpl(async () => {
      active.delete(orderId);
      try {
        await onTimeout(orderId, restaurantId);
      } catch (err) {
        console.error('aggregatorRing.onTimeout failed', err);
      }
      safeEmit(restaurantId, 'aggregator:ring_done', { orderId, reason: 'timeout' });
    }, hardCapMs);
    timers.push(timeoutHandle);
  }

  function cancel(orderId, _reason) {
    const state = active.get(orderId);
    if (!state) return;
    for (const h of state.timers) clearTimeoutImpl(h);
    active.delete(orderId);
    // No emit here: the caller already knows (they triggered the cancel).
    // Only the timeout path emits 'aggregator:ring_done' — the modal needs
    // that to auto-dismiss when the owner doesn't act in time.
  }

  function has(orderId) {
    return active.has(orderId);
  }

  return { start, cancel, has, _active: active };
}

export default createRingService;
