import { useCallback, useEffect, useRef } from 'react';

/**
 * Run `fn` at most once per `ms`. A call inside the window is deferred to the end
 * of the window — never dropped — and several such calls collapse into one run.
 * Returns a stable function; it always calls the latest `fn`.
 */
export default function useTrailingThrottle(fn, ms) {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const lastRef = useRef(0);
  const timerRef = useRef(null);

  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);

  return useCallback(() => {
    const elapsed = Date.now() - lastRef.current;
    if (elapsed >= ms) {
      lastRef.current = Date.now();
      fnRef.current();
      return;
    }
    if (timerRef.current) return;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      lastRef.current = Date.now();
      fnRef.current();
    }, ms - elapsed);
  }, [ms]);
}
