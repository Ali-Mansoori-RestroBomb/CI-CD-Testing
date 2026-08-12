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
 * Flow: name the screen → start pairing → render the code + a countdown to
 * expiresAt → poll listKdsDevices() every 3s → once the device count rises, the
 * new screen claimed the code → onPaired → onClose.
 *
 * The name step is why this does not start pairing the instant it opens. The
 * label is written onto the PairingSession and copied to the device when the TV
 * claims the code, so it can only be chosen BEFORE the code exists. Skipping it
 * (Enter on an empty field) is one keystroke and the server falls back to
 * "Kitchen screen" — the paired-screens list prints each screen's id underneath,
 * which is what the TV shows on its own host screen, so two unnamed TVs are
 * still tellable apart.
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
  const [deviceLabel, setDeviceLabel] = useState('');
  const [starting, setStarting] = useState(false);
  const initialDeviceCount = useRef(0);
  // Set on unmount and on close, so a start that is still in flight cannot write
  // a code into a modal the operator has already dismissed.
  const abandoned = useRef(false);

  // Reset on every open/close, so reopening does not show the last code.
  useEffect(() => {
    abandoned.current = !open;
    setSession(null);
    setError(null);
    setStarting(false);
    if (!open) return undefined;
    setDeviceLabel('');
    return () => { abandoned.current = true; };
  }, [open]);

  const begin = async () => {
    if (starting || session) return;
    setStarting(true);
    setError(null);
    try {
      // Capture the current device count so we can detect a NEW screen appearing.
      try {
        const status = await listKdsDevices();
        initialDeviceCount.current = status?.total || 0;
      } catch {
        initialDeviceCount.current = 0;
      }
      const s = await startKdsPairing(deviceLabel.trim() || undefined);
      if (!abandoned.current) setSession(s);
    } catch (e) {
      if (!abandoned.current) setError(e?.response?.data?.error || e.message);
    } finally {
      if (!abandoned.current) setStarting(false);
    }
  };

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
            {deviceLabel.trim() && (
              <div className="text-sm text-gray-700">
                Pairing <span className="font-medium text-gray-900">{deviceLabel.trim()}</span>.
              </div>
            )}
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
          <form
            className="space-y-4"
            onSubmit={(e) => { e.preventDefault(); begin(); }}
          >
            <div>
              <label htmlFor="kds-screen-name" className="block text-sm font-medium text-gray-700">
                Name this screen <span className="font-normal text-gray-500">(optional)</span>
              </label>
              <input
                id="kds-screen-name"
                type="text"
                autoFocus
                maxLength={80}
                value={deviceLabel}
                onChange={(e) => setDeviceLabel(e.target.value)}
                placeholder="Kitchen pass TV"
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
              />
              {/* Said plainly, because the name cannot be changed afterwards — it is
                  written onto the pairing code, not onto the screen. */}
              <p className="mt-1 text-xs text-gray-500">
                Shown in this list so you can tell your screens apart. Pick it now — it is
                attached to the pairing code, so it cannot be changed later.
              </p>
            </div>
            <button
              type="submit"
              disabled={starting}
              className="w-full rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {starting ? 'Getting a code…' : 'Get a pairing code'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
