/**
 * KdsScreensSection — Kitchen screens (Android TV KDS pairing).
 *
 * Sits in the same "Kitchen & printing" category as "Printer mode" so pairing
 * a screen and pairing a print agent read as one device-pairing mental
 * model, not two unrelated features an owner has to find separately (see
 * PairedDevicesList / PrinterModeSelector).
 *
 * Owns the fetch/poll/revoke state itself — PairedScreensList is a pure
 * list, same shape as the test in
 * ../../../../components/owner/__tests__/pairedScreensList.test.jsx.
 *
 * Props: { restaurant, notify }
 *   notify(type, msg) — 'success' | 'error'
 */
import { useState, useEffect } from 'react';
import PairedScreensList from '../../../../components/owner/PairedScreensList.jsx';
import PairKitchenScreenModal from '../../../../components/owner/PairKitchenScreenModal.jsx';
import { listKdsDevices, revokeKdsDevice, updateKdsDeviceScreen } from '../../../../api/printAgent.js';

export default function KdsScreensSection({ restaurant, notify }) {
  const [devices, setDevices] = useState(null); // null = still loading
  const [loadError, setLoadError] = useState(null);
  const [pairOpen, setPairOpen] = useState(false);
  const [revokingId, setRevokingId] = useState(null);
  const [savingId, setSavingId] = useState(null);

  const load = async () => {
    try {
      const data = await listKdsDevices();
      setDevices(data?.devices ?? []);
      setLoadError(null);
    } catch (e) {
      setLoadError(e?.response?.data?.error || e.message);
    }
  };

  useEffect(() => {
    let cancelled = false;
    let timer;
    const poll = async () => {
      await load();
      if (!cancelled) timer = setTimeout(poll, 15_000);
    };
    poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one poll loop for the section's lifetime
  }, []);

  /**
   * Point a paired screen at a different board. The screen re-reads its own
   * bootstrap once a minute, so it switches over on its own — nobody has to walk
   * to the wall and reload it.
   */
  async function handleScreenChange(deviceId, screen) {
    setSavingId(deviceId);
    try {
      await updateKdsDeviceScreen(deviceId, screen);
      await load();
      notify?.('success', screen === 'pickup' ? 'Now showing the customer pickup board' : 'Now showing the kitchen board');
    } catch (e) {
      notify?.('error', e?.response?.data?.error || 'Could not change what this screen shows');
    } finally {
      setSavingId(null);
    }
  }

  async function handleRevoke(deviceId) {
    if (!confirm('Remove this kitchen screen? It will stop receiving orders immediately.')) return;
    setRevokingId(deviceId);
    try {
      await revokeKdsDevice(deviceId);
      await load();
      notify?.('success', 'Kitchen screen removed');
    } catch (e) {
      notify?.('error', e?.response?.data?.error || 'Could not remove screen');
    } finally {
      setRevokingId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-gray-900">Kitchen screens (Android TV)</h3>
        <button
          type="button"
          onClick={() => setPairOpen(true)}
          className="px-3 py-1.5 text-sm bg-orange-500 text-white rounded hover:bg-orange-600"
        >
          Pair a kitchen screen
        </button>
      </div>
      <p className="text-xs text-gray-500">
        A paired TV stays signed in — there is no expiry, only Remove. Each screen shows
        either the live kitchen board, or the customer pickup board of ready orders for a
        self-serve counter.
      </p>

      {loadError && (
        <div className="text-sm text-red-700">Could not load paired screens: {loadError}</div>
      )}
      {devices === null && !loadError ? (
        <div className="text-sm text-gray-500">Loading paired screens…</div>
      ) : (
        <PairedScreensList
          devices={devices ?? []}
          onRevoke={(deviceId) => { if (revokingId !== deviceId) handleRevoke(deviceId); }}
          revokingId={revokingId}
          onScreenChange={handleScreenChange}
          savingId={savingId}
        />
      )}

      <PairKitchenScreenModal
        open={pairOpen}
        onClose={() => setPairOpen(false)}
        onPaired={load}
        restaurant={restaurant}
      />
    </div>
  );
}
