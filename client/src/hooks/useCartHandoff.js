import { useEffect, useRef } from 'react';
import { publishPendingCart, clearPendingCart, takeHandoff } from '../services/cartHandoff.js';

/**
 * Wire a punch screen to the hub handoff: publish the live cart, and pick up
 * whatever the previous origin handed over.
 *
 * One hook for every punch surface so they cannot drift — the failure this fixes
 * was one half of the mechanism existing without the other, and then one surface
 * being wired while another was not. The routed surfaces are `QsrPosPage` and the
 * spot map's `OrderScreen` (which SpotMapPage mounts for BOTH the dine-in floor
 * and the takeaway lane); `ItemGridCart` is wired too, but nothing routes to it
 * today — see spotmap/__tests__/cartHandoff.test.jsx.
 *
 * @param {string} surface a value from CART_SURFACES
 * @param {object|null} payload `{ items, ...anything else the screen needs back }`
 * @param {(handed: object) => void} onRestore called once, on arrival, with the
 *   handed-over payload. Restore state from it; the fragment is already cleared.
 */
export default function useCartHandoff(surface, payload, onRestore) {
  // A ref, not a dependency: the restore must run exactly once on arrival, and
  // callers pass an inline closure that changes identity on every render.
  const restoreRef = useRef(onRestore);
  restoreRef.current = onRestore;

  useEffect(() => {
    const handed = takeHandoff(surface);
    if (handed) restoreRef.current?.(handed);
  }, [surface]);

  // Compared by value: every render builds a fresh payload object, and publishing
  // on identity alone would write to the store on every keystroke and every tick.
  const signature = JSON.stringify(payload ?? null);
  useEffect(() => {
    publishPendingCart(surface, payload);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [surface, signature]);

  // Leaving the screen: whatever was in the cart is no longer in flight, and a
  // stale one must not ride along on a switch made from somewhere else.
  useEffect(() => clearPendingCart, []);
}
