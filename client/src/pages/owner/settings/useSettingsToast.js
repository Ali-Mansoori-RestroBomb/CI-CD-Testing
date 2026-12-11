import { useState, useCallback, useRef, useEffect } from 'react';

/**
 * Lightweight toast state for the settings shell.
 *
 * Returns:
 *   toast  — { type: 'success'|'error', msg: string } | null
 *   notify — (type, msg) => void  — sets toast, auto-clears after 3 s
 */
export function useSettingsToast() {
  const [toast, setToast] = useState(null);
  const timerRef = useRef(null);

  const notify = useCallback((type, msg) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    setToast({ type, msg });
    timerRef.current = setTimeout(() => setToast(null), 3000);
  }, []);

  // Cleanup on unmount
  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);

  return { toast, notify };
}
