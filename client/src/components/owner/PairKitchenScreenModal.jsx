import { useEffect, useRef, useState } from 'react';
import { startKdsPairing, listKdsDevices } from '../../api/printAgent.js';
import { kitchenDisplayEnabled } from '../../utils/kitchenDisplay.js';

/**
 * Pair a new kitchen screen (Android TV).
 *
 * Mirrors PairNewDeviceModal's countdown + poll approach on purpose — same
 * flow, one device kind swapped for another, not a new pairing UI to learn.
 * Two differences from that modal: there is no QR payload (a TV app takes the
 * code by remote, not a camera), and there is no separate "Paired!" screen —
 * once the screen shows up it just closes, and the freshly-refreshed
 * PairedScreensList underneath is the confirmation.
 *
 * Flow: start pairing → render the code + a countdown to expiresAt → poll
 * listKdsDevices() every 3s → once the device count rises, the new screen
 * claimed the code → onPaired → onClose.
 *
 * Props:
 *   - open: bool
 *   - onClose: () => void
 *   - onPaired: () => void
 *   - restaurant: current restaurant doc — used only to warn when this
 *     outlet is kot_only, where kitchenDisplayEnabled() is false and
 *     /kitchen renders KitchenDisplayOff. A TV paired there has nothing to
 *     show; better to say so before it's mounted on a wall than after.
 */
export default function PairKitchenScreenModal({ open, onClose, onPaired, restaurant }) {
  const [session, setSession] = useState(null); // { pairingId, shortCode, expiresAt }
  const [error, setError] = useState(null);
  const [remainingSec, setRemainingSec] = useState(0);
  const initialDeviceCount = useRef(0);

  // Start pairing when the modal opens.
  useEffect(() => {
    if (!open) {
      setSession(null);
      setError(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        // Capture the current device count so we can detect a NEW screen appearing.
        try {
          const status = await listKdsDevices();
          initialDeviceCount.current = status?.total || 0;
        } catch {
          initialDeviceCount.current = 0;
        }
        const s = await startKdsPairing();
        if (!cancelled) setSession(s);
      } catch (e) {
        if (!cancelled) setError(e?.response?.data?.error || e.message);
      }
    })();
    return () => { cancelled = true; };
  }, [open]);

  // Countdown.
  useEffect(() => {
    if (!session?.expiresAt) return;
    const expiresAtMs = new Date(session.expiresAt).getTime();
    const tick = () => {
      const remaining = Math.max(0, Math.round((expiresAtMs - Date.now()) / 1000));
      setRemainingSec(remaining);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [session]);

  // Poll for the new screen to connect.
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    let timer;
    const poll = async () => {
      try {
        const status = await listKdsDevices();
        if (cancelled) return;
        if ((status?.total || 0) > initialDeviceCount.current) {
          onPaired?.();
          onClose?.();
          return; // stop polling
        }
      } catch {
        /* ignore polling errors */
      }
      if (!cancelled) timer = setTimeout(poll, 3000);
    };
    poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onPaired/onClose intentionally
    // excluded: they're event callbacks, not poll inputs, and including them would restart
    // the 3s cadence on every parent render instead of only when a new session starts.
  }, [session]);

  if (!open) return null;

  const kotOnly = !kitchenDisplayEnabled(restaurant);

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold">Pair a kitchen screen</h3>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-700" aria-label="Close">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" className="w-5 h-5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 5l10 10M15 5L5 15" />
            </svg>
          </button>
        </div>

        {kotOnly && (
          <div className="bg-amber-50 border border-amber-200 rounded p-3 text-sm text-amber-800 mb-4">
            This outlet's kitchen mode is KOT only — the kitchen display is off, so a paired
            screen will show nothing here. Switch kitchen mode in Settings first if you want a
            TV to actually work.
          </div>
        )}

        {error && (
          <div className="text-sm text-red-700 mb-4">Error: {error}</div>
        )}

        {session ? (
          <div className="space-y-4">
            <div className="text-sm text-gray-700">Enter this code in the kitchen screen's TV app:</div>
            <div className="font-mono text-2xl font-bold tracking-wider bg-gray-100 px-4 py-2 rounded select-all text-center">
              {session.shortCode}
            </div>
            <div className="text-xs text-gray-600">
              {remainingSec > 0
                ? `Expires in ${Math.floor(remainingSec / 60)}:${String(remainingSec % 60).padStart(2, '0')}`
                : 'Expired — close and reopen to get a new code.'}
            </div>
            <div className="flex items-center gap-2 text-sm text-gray-600">
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" className="w-4 h-4 animate-spin">
                <path strokeLinecap="round" d="M10 3a7 7 0 1 0 7 7" />
              </svg>
              Waiting for the screen to connect…
            </div>
          </div>
        ) : (
          <div className="text-sm text-gray-500 py-4">Starting pairing session…</div>
        )}
      </div>
    </div>
  );
}
