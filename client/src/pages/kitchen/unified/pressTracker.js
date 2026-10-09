/**
 * One press = pointerdown → pointerup on the same IDENTITY (orderId:row), not the
 * same DOM element. A browser only fires `click` when down and up land on the
 * same element and it did not take the press over for scrolling; on a kitchen TV
 * (air mouse that reports as touch, a board that scrolls past 4 orders) that is
 * how taps vanished at Benne Podi (2026-10-08). Here a press counts if it is
 * released on the same item within `slopPx`, however long it was held.
 *
 * Kept free of React and the DOM so every rule is unit-tested.
 */
export function createPressTracker({ slopPx = 30, clickDedupeMs = 700, onLost } = {}) {
  let active = null;          // { id, x, y }
  const handledAt = new Map(); // id -> time the pointer path fired
  let lost = 0;
  const loseIt = (why) => { lost += 1; onLost?.(why); };

  return {
    down(id, x, y) { active = { id, x, y }; },
    up(id, x, y, t) {
      const a = active; active = null;
      if (!a) return false;
      if (a.id !== id || Math.hypot(x - a.x, y - a.y) > slopPx) { loseIt('moved'); return false; }
      handledAt.set(id, t);
      return true;
    },
    cancel() { if (active) { active = null; loseIt('cancel'); } },
    click(id, detail, t) {
      if (detail === 0) return true; // keyboard / D-pad OK
      const h = handledAt.get(id);
      if (h != null && t - h <= clickDedupeMs) { handledAt.delete(id); return false; }
      return true;
    },
    lostCount: () => lost,
    resetLost() { lost = 0; },
  };
}
