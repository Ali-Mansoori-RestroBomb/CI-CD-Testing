import { useEffect, useRef, useState } from 'react';
import { startKioskPair, listKiosks } from '../../api/hr.js';

/**
 * Pair a new counter tablet (HR self-marking kiosk, project B).
 *
 * Mirrors PairKitchenScreenModal / PairNewDeviceModal (print agents, kitchen
 * screens): a code, a countdown, and polling for the device to land — the
 * owner learns pairing worked by seeing the kiosk appear, not by the tablet
 * telling the dashboard anything (it has no session to tell anyone anything
 * with).
 *
 * Polling compares the kiosk COUNT against what it was right before pairing
 * started, not "any kiosk exists" — a store with one kiosk already paired
 * would otherwise resolve on the very first poll tick, before the new tablet
 * had a chance to claim the code. Same guard those two sibling modals use for
 * their own device kinds (`initialAgentCount` / `initialDeviceCount`).
 *
 * Props: { restaurantId, onClose, onPaired(kiosks) }
 */
export default function PairKioskModal({ restaurantId, onClose, onPaired }) {
  const [session, setSession] = useState(null);
  const [error, setError] = useState('');
  const [left, setLeft] = useState(0);
  const initialCount = useRef(0);
  const abandoned = useRef(false);

  useEffect(() => {
    abandoned.current = false;
    (async () => {
      try {
        const { kiosks } = await listKiosks(restaurantId);
        initialCount.current = kiosks?.length || 0;
      } catch {
        initialCount.current = 0;
      }
      try {
        const s = await startKioskPair(restaurantId, 'Counter tablet');
        if (!abandoned.current) setSession(s);
      } catch (e) {
        if (!abandoned.current) setError(e?.response?.data?.error || 'Could not start pairing');
      }
    })();
    return () => { abandoned.current = true; };
  }, [restaurantId]);

  // Countdown.
  useEffect(() => {
    if (!session?.expiresAt) return undefined;
    const tick = () => setLeft(Math.max(0, Math.round((new Date(session.expiresAt) - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [session]);

  // Poll for the tablet to claim the code.
  useEffect(() => {
    if (!session) return undefined;
    let cancelled = false;
    const t = setInterval(async () => {
      try {
        const { kiosks } = await listKiosks(restaurantId);
        if (cancelled) return;
        if ((kiosks?.length || 0) > initialCount.current) {
          cancelled = true;
          clearInterval(t);
          onPaired?.(kiosks);
          onClose();
        }
      } catch { /* keep polling — a transient failure here isn't fatal */ }
    }, 3000);
    return () => { cancelled = true; clearInterval(t); };
  }, [session, restaurantId, onPaired, onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-md rounded-lg bg-white p-6 shadow-xl">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-semibold">Pair a counter tablet</h3>
          <button type="button" onClick={onClose} className="text-gray-500 hover:text-gray-700" aria-label="Close">✕</button>
        </div>

        {error && <p className="text-sm text-red-700">{error}</p>}
        {!error && !session && <p className="text-sm text-gray-500">Getting a code…</p>}

        {session && (
          <>
            <p className="text-sm text-gray-700">
              On the tablet, open <code className="rounded bg-gray-100 px-1">/hr/kiosk</code> and enter:
            </p>
            <p className="my-6 text-center text-4xl font-bold tracking-[0.3em] text-gray-900">{session.shortCode}</p>
            <p className="text-center text-xs text-gray-500">
              {left > 0
                ? `Expires in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
                : 'Expired — close and reopen to get a new code.'}
            </p>
            <div className="mt-3 flex items-center justify-center gap-2 text-sm text-gray-600">
              <span className="inline-block animate-pulse">◌</span> Waiting for the tablet to connect…
            </div>
          </>
        )}
      </div>
    </div>
  );
}
