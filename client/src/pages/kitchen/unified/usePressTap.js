import { useCallback } from 'react';

const now = () => performance.now();

/** Button props that route a press through `tracker` (see pressTracker.js). */
export default function usePressTap(tracker, id, onTap, { disabled = false } = {}) {
  const fire = useCallback(() => { if (!disabled) onTap(); }, [disabled, onTap]);
  return {
    onPointerDown: (e) => { if (e.button === 0 || e.pointerType !== 'mouse') tracker.down(id, e.clientX, e.clientY, now()); },
    onPointerUp: (e) => { if (tracker.up(id, e.clientX, e.clientY, now())) { e.currentTarget?.focus?.({ preventScroll: true }); fire(); } },
    onPointerCancel: () => tracker.cancel(id, now()),
    onClick: (e) => { if (tracker.click(id, e.detail, now())) fire(); },
  };
}
