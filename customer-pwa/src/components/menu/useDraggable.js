import { useState, useCallback, useEffect, useRef } from 'react';

const STORAGE_KEY = 'waiterWidgetPosition';
const DEFAULT_INSET = 16;
const DEFAULT_BOTTOM = 80; // above typical bottom nav

function getDefaultPosition() {
  if (typeof window === 'undefined') return { x: null, y: null, anchor: 'bottom-right' };
  return {
    x: window.innerWidth - 56 - DEFAULT_INSET,
    y: window.innerHeight - 56 - DEFAULT_BOTTOM,
    anchor: 'bottom-right',
  };
}

function loadStoredPosition() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const { x, y } = JSON.parse(raw);
    if (typeof x === 'number' && typeof y === 'number') return { x, y, anchor: 'fixed' };
  } catch (_) {}
  return null;
}

function savePosition(x, y) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ x, y }));
  } catch (_) {}
}

/**
 * Hook for a draggable fixed-position widget.
 * Returns { position, style, dragHandlers, dragDidOccurRef }.
 * - dragDidOccurRef: ref set to true when the last pointer sequence was a drag (so consumer can skip click).
 */
export function useDraggable(dragDidOccurRef) {
  const [state, setState] = useState(() => {
    const stored = loadStoredPosition();
    if (stored) return stored;
    return getDefaultPosition();
  });

  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0, elX: 0, elY: 0 });
  const didMoveRef = useRef(false);

  const updatePosition = useCallback((clientX, clientY) => {
    const x = Math.max(0, Math.min(clientX - dragStart.elX, window.innerWidth - 56));
    const y = Math.max(0, Math.min(clientY - dragStart.elY, window.innerHeight - 56));
    setState({ x, y, anchor: 'fixed' });
    savePosition(x, y);
  }, [dragStart.elX, dragStart.elY]);

  const onPointerDown = useCallback(
    (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      didMoveRef.current = false;
      const el = e.currentTarget;
      const rect = el.getBoundingClientRect();
      const anchor = state.anchor === 'fixed' ? { x: state.x, y: state.y } : { x: rect.left, y: rect.top };
      setDragStart({ x: e.clientX, y: e.clientY, elX: e.clientX - anchor.x, elY: e.clientY - anchor.y });
      setIsDragging(true);
      el.setPointerCapture?.(e.pointerId);
    },
    [state.anchor, state.x, state.y]
  );

  useEffect(() => {
    if (!isDragging) return;
    const onMove = (e) => {
      didMoveRef.current = true;
      updatePosition(e.clientX, e.clientY);
    };
    const onUp = () => {
      if (didMoveRef.current && dragDidOccurRef) dragDidOccurRef.current = true;
      didMoveRef.current = false;
      setIsDragging(false);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [isDragging, updatePosition, dragDidOccurRef]);

  const style =
    state.anchor === 'fixed'
      ? { position: 'fixed', left: state.x, top: state.y }
      : { position: 'fixed', right: DEFAULT_INSET, bottom: DEFAULT_BOTTOM };

  return { position: state, style, dragHandlers: { onPointerDown }, isDragging, dragDidOccurRef };
}
