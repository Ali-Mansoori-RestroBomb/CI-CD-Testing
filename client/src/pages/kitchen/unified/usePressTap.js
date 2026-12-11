import { useCallback } from 'react';

const now = () => performance.now();

// Set on the element itself, not through React state: the pressed look must not wait
// for a render on a slow TV. `:active` is not enough, Chrome does not reliably apply
// it during a touch.
const PRESSED = 'data-pressed';

const isInside = (el, x, y) => {
  const r = el?.getBoundingClientRect?.();
  return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
};

/** Button props that route a press through `tracker` (see pressTracker.js). */
export default function usePressTap(tracker, id, onTap, { disabled = false } = {}) {
  const fire = useCallback(() => { if (!disabled) onTap(); }, [disabled, onTap]);
  return {
    onPointerDown: (e) => {
      if (e.button === 0 || e.pointerType !== 'mouse') {
        tracker.down(id, e.clientX, e.clientY, now());
        if (!disabled) e.currentTarget?.setAttribute?.(PRESSED, '');
      }
    },
    onPointerUp: (e) => {
      e.currentTarget?.removeAttribute?.(PRESSED);
      if (tracker.up(id, e.clientX, e.clientY, now(), { inside: isInside(e.currentTarget, e.clientX, e.clientY) })) { e.currentTarget?.focus?.({ preventScroll: true }); fire(); }
    },
    onPointerLeave: (e) => { e.currentTarget?.removeAttribute?.(PRESSED); },
    onPointerCancel: (e) => { e.currentTarget?.removeAttribute?.(PRESSED); tracker.cancel(id, now()); },
    onClick: (e) => { if (tracker.click(id, e.detail, now())) fire(); },
    // A held OK / Enter auto-repeats keydown, and each repeat clicks a button —
    // after the first tap re-renders, that lands on whatever row took focus.
    // Space clicks on keyup, so its repeats are harmless, but are swallowed too.
    onKeyDown: (e) => { if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault(); },
  };
}
