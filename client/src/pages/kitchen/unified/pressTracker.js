/**
 * One press = pointerdown → pointerup on the same IDENTITY (orderId:row), not the
 * same DOM element. A browser only fires `click` when down and up land on the
 * same element and it did not take the press over for scrolling; on a kitchen TV
 * (air mouse that reports as touch, a board that scrolls past 4 orders) that is
 * how taps vanished at Benne Podi (2026-10-08). Here a press counts if it is
 * released on the same item, within `slopPx` or anywhere still on the button
 * (`inside`: a finger stays captured by its button, so only the caller can see
 * that), however long it was held.
 *
 * Kept free of React and the DOM so every rule is unit-tested.
 */
export function createPressTracker({ slopPx = 30, clickDedupeMs = 700, onLost } = {}) {
  let active = null;          // { id, x, y }
  const handledAt = new Map(); // id -> time the pointer path fired
  let lost = 0;
  const loseIt = (why) => { lost += 1; onLost?.(why); };

  return {
    down(id, x, y) {
      // A press still active here lost its pointerup (its element unmounted): count it.
      if (active) loseIt('replaced');
      active = { id, x, y };
    },
    up(id, x, y, t, { inside = false } = {}) {
      const a = active; active = null;
      // Prune dedupe entries that can no longer match a click, so a long session stays bounded.
      for (const [hid, h] of handledAt) if (t - h > clickDedupeMs) handledAt.delete(hid);
      if (!a) return false;
      if (a.id !== id || (!inside && Math.hypot(x - a.x, y - a.y) > slopPx)) { loseIt('moved'); return false; }
      handledAt.set(id, t);
      return true;
    },
    cancel() { if (active) { active = null; loseIt('cancel'); } },
    click(id, detail, t) {
      // The pointer path already fired for this id moments ago: this click is its
      // trailing echo. Some browsers synthesise that echo with detail 0, so the
      // de-dupe does not look at `detail`. A keyboard / D-pad OK with no recent
      // pointer tap on the id still fires.
      const h = handledAt.get(id);
      if (h != null && t - h <= clickDedupeMs) { handledAt.delete(id); return false; }
      return true;
    },
    lostCount: () => lost,
    resetLost() { lost = 0; },
  };
}
